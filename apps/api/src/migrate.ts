import { Store } from "./store";

const database = process.env.API_DB ?? "api.sqlite3";
const store = new Store(database);
store.close();
console.log(`Миграции применены: ${database}`);
