/** Browser entry point: the only place the page reads the clock, the time zone and the real fetch. */
import { render } from "preact";
import { createApi } from "./api";
import { App } from "./components/App";

const root = document.getElementById("app");
if (root !== null) {
  render(
    <App
      api={createApi(window.fetch.bind(window))}
      nowMs={Date.now()}
      now={() => Date.now()}
      timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
      storage={window.localStorage}
    />,
    root,
  );
}
