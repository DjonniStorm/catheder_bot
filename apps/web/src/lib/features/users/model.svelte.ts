import type { TelegramUser } from "@catheder/shared";

import { panelApi } from "$lib/api/panel";

import { Resource } from "../resource.svelte";

export class UsersModel {
  readonly users = new Resource<TelegramUser[]>();
  query = $state("");
  page = $state(0);
  readonly pageSize = 25;
  filtered = $derived(
    (this.users.data ?? []).filter((user) =>
      [user.id, user.username, user.firstName, user.lastName].some(
        (value) =>
          value?.toLocaleLowerCase().includes(this.query.trim().toLocaleLowerCase()) === true,
      ),
    ),
  );
  visible = $derived(
    this.filtered.slice(this.page * this.pageSize, (this.page + 1) * this.pageSize),
  );
  load(): Promise<void> {
    return this.users.load(() => panelApi.users());
  }
}
