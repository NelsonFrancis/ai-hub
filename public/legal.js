// Legal pages: keep the © year current.
document.querySelectorAll("[data-year]").forEach(el => { el.textContent = String(new Date().getFullYear()); });
