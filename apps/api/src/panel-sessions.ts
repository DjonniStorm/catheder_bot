const cookieName = "catheder_session";
const lifetimeSeconds = 12 * 60 * 60;
const attemptWindowMs = 60_000;
const maxAttempts = 8;

type LoginResult = { kind: "authenticated"; cookie: string } | { kind: "denied" | "limited" };

const sessionToken = (request: Request): string =>
  request.headers.get("cookie")?.match(/(?:^|;\s*)catheder_session=([\da-f-]{36})(?:;|$)/u)?.[1] ??
  "";

export class PanelSessions {
  private readonly passwordHash: string;
  private readonly sessions = new Map<string, number>();
  private attempts = 0;
  private windowEndsAt = 0;

  constructor(
    password: string,
    private readonly secureCookies = false,
  ) {
    if (password.length < 12 || password.length > 256 || password.trim() === "") {
      throw new Error("Укажи ADMIN_PASSWORD длиной от 12 до 256 символов");
    }
    this.passwordHash = Bun.password.hashSync(password);
  }

  async login(password: string, request: Request): Promise<LoginResult> {
    const now = Date.now();
    if (now >= this.windowEndsAt) {
      this.attempts = 0;
      this.windowEndsAt = now + attemptWindowMs;
    }
    if (this.attempts >= maxAttempts) {
      return { kind: "limited" };
    }
    this.attempts += 1;
    if (!(await Bun.password.verify(password, this.passwordHash))) {
      return { kind: "denied" };
    }
    this.attempts = 0;
    this.sessions.delete(sessionToken(request));
    for (const [token, expires] of this.sessions) {
      if (expires <= now) {
        this.sessions.delete(token);
      }
    }
    const token = crypto.randomUUID();
    this.sessions.set(token, now + lifetimeSeconds * 1000);
    return { kind: "authenticated", cookie: this.cookie(token, lifetimeSeconds) };
  }

  authorized(request: Request): boolean {
    const token = sessionToken(request);
    const expires = this.sessions.get(token) ?? 0;
    if (expires <= Date.now()) {
      this.sessions.delete(token);
      return false;
    }
    return true;
  }

  logout(request: Request): string {
    this.sessions.delete(sessionToken(request));
    return this.cookie("", 0);
  }

  private cookie(token: string, maxAge: number): string {
    const secure = this.secureCookies ? "; Secure" : "";
    return `${cookieName}=${token}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${String(maxAge)}${secure}`;
  }
}
