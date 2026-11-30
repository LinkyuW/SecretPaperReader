const opacityKey = "paperWindowOpacity";
const colorKey = "paperWindowBackground";
const toolbarKey = "paperWindowShowToolbar";
const defaultOpacity = 100;
const minimumOpacity = 20;
const validColor = /^#[\da-f]{6}$/iu;

function themeFor(color) {
  const [red, green, blue] = [1, 3, 5].map(index => {
    const channel = parseInt(color.slice(index, index + 2), 16) / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  });
  return red * .2126 + green * .7152 + blue * .0722 >= .19 ? "light" : "dark";
}

export function initializeAppearance(host) {
  if (!host) return;
  const dialog = document.getElementById("appearance");
  const open = document.getElementById("appearance-button");
  const toolbar = document.getElementById("toolbar");
  const showToolbar = document.getElementById("show-toolbar");
  const menuToolbar = document.getElementById("context-toolbar");
  const slider = document.getElementById("window-opacity");
  const percentage = document.getElementById("opacity-value");
  const colorValue = document.getElementById("color-value");
  const pick = document.getElementById("pick-screen-color");
  const status = document.getElementById("appearance-status");
  const root = document.documentElement;
  const savedOpacity = Number(localStorage.getItem(opacityKey));
  const savedColor = localStorage.getItem(colorKey);
  let opacity = savedOpacity >= minimumOpacity && savedOpacity <= defaultOpacity
    ? Math.round(savedOpacity) : defaultOpacity;
  let color = validColor.test(savedColor ?? "") ? savedColor : null;
  let picking = false;

  function apply() {
    if (color) {
      const scheme = themeFor(color);
      root.dataset.screenTheme = "";
      root.style.setProperty("--picked", color);
      root.style.setProperty("--theme-scheme", scheme);
      root.style.setProperty("--theme-ink", scheme === "light" ? "#0a0a0a" : "#ffffff");
      localStorage.setItem(colorKey, color);
    } else {
      delete root.dataset.screenTheme;
      for (const property of ["--picked", "--theme-scheme", "--theme-ink"]) root.style.removeProperty(property);
      localStorage.removeItem(colorKey);
    }
    slider.value = opacity;
    percentage.value = opacity + "%";
    slider.setAttribute("aria-valuetext", percentage.value);
    colorValue.value = color || "";
    localStorage.setItem(opacityKey, String(opacity));
    host.postMessage({ type: "appearance", opacity, color });
  }

  function openDialog() {
    if (dialog.open || picking) return;
    status.textContent = "";
    dialog.showModal();
  }

  function setToolbarVisible(visible) {
    toolbar.hidden = !visible;
    showToolbar.checked = visible;
    menuToolbar.setAttribute("aria-checked", String(visible));
    localStorage.setItem(toolbarKey, String(visible));
  }

  open.addEventListener("click", openDialog);
  document.getElementById("context-appearance").addEventListener("click", openDialog);
  showToolbar.addEventListener("change", () => setToolbarVisible(showToolbar.checked));
  menuToolbar.addEventListener("click", () => {
    setToolbarVisible(toolbar.hidden);
  });
  document.getElementById("close-appearance").addEventListener("click", () => dialog.close());
  slider.addEventListener("input", () => {
    opacity = slider.valueAsNumber;
    apply();
  });
  function finishPicking(newColor, error = "") {
    picking = false;
    pick.disabled = false;
    if (validColor.test(newColor ?? "")) {
      color = newColor.toUpperCase();
      apply();
    } else {
      openDialog();
      status.textContent = error;
      pick.focus();
    }
  }

  pick.addEventListener("click", () => {
    picking = true;
    pick.disabled = true;
    dialog.close();
    host.postMessage({ type: "pick-color" });
  });
  colorValue.addEventListener("change", () => {
    const entered = colorValue.value.trim();
    const hex = entered && (entered.startsWith("#") ? entered : "#" + entered);
    if (hex && !validColor.test(hex)) {
      colorValue.value = color || "";
      status.textContent = "请输入六位 HEX 色值，例如 #EAEAEA。";
      return;
    }
    status.textContent = "";
    color = hex ? hex.toUpperCase() : null;
    apply();
  });
  colorValue.addEventListener("keydown", event => {
    if (event.key === "Enter") colorValue.blur();
  });
  document.getElementById("reset-appearance").addEventListener("click", () => {
    opacity = defaultOpacity;
    color = null;
    status.textContent = "";
    apply();
  });
  host.addEventListener("message", ({ data }) => {
    if (data?.type !== "screen-color") return;
    finishPicking(data.color, data.error || "");
  });
  apply();
  setToolbarVisible(localStorage.getItem(toolbarKey) !== "false");
  open.hidden = false;
  return openDialog;
}
