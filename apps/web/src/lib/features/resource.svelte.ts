import { HttpError } from "../api/requests";

interface Task<T> {
  promise: Promise<T>;
  abort: () => void;
}

export class Resource<T> {
  data = $state<T | null>(null);
  error = $state("");
  loading = $state(false);
  private task: Task<T> | null = null;

  async load(start: () => Task<T>): Promise<void> {
    this.task?.abort();
    const task = start();
    this.task = task;
    this.loading = true;
    this.error = "";
    try {
      const data = await task.promise;
      if (this.task === task) {
        this.data = data;
      }
    } catch (error) {
      if (this.task === task) {
        this.error =
          error instanceof HttpError
            ? `Ошибка API: ${String(error.status)}`
            : "Не удалось загрузить данные";
      }
    } finally {
      if (this.task === task) {
        this.loading = false;
        this.task = null;
      }
    }
  }

  dispose(): void {
    this.task?.abort();
    this.task = null;
    this.loading = false;
  }
}
