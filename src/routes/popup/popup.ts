import browser from "webextension-polyfill";

const dot = document.getElementById("dot") as HTMLSpanElement;
const status = document.getElementById("status") as HTMLSpanElement;

function render(connected: boolean, port: number | null) {
  dot.classList.remove("connected", "disconnected");
  dot.classList.add(connected ? "connected" : "disconnected");
  status.textContent = connected
    ? `Connected to OS Monitor${port ? ` (port ${port})` : ""}`
    : "OS Monitor not connected";
}

async function refresh() {
  try {
    const res = (await browser.runtime.sendMessage({
      type: "get_status",
    })) as { connected: boolean; port: number | null } | undefined;
    render(Boolean(res?.connected), res?.port ?? null);
  } catch {
    render(false, null);
  }
}

refresh();
setInterval(refresh, 2000);
