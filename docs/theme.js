export function setupTheme() {
  const select = document.getElementById('theme');
  try {
    const saved = localStorage.getItem('jsd-theme');
    if ([...select.options].some((option) => option.value === saved)) select.value = saved;
  } catch {}
  const apply = () => {
    document.documentElement.dataset.theme = select.value;
  };
  select.addEventListener('change', () => {
    apply();
    try {
      localStorage.setItem('jsd-theme', select.value);
    } catch {}
  });
  apply();
}
