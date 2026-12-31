import { mount } from "svelte";

import App from "./App.svelte";

import "./app.css";

const target = document.querySelector("#app");
if (target === null) {
  throw new Error("Не найден элемент #app");
}

mount(App, { target });
