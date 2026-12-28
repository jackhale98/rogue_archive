// The chosen theme and text size, before the first paint (the stored settings load a moment later).
try {
  const root = document.documentElement;
  const theme = localStorage.getItem('rogue-archive:theme');
  if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
  if (localStorage.getItem('rogue-archive:text-size') === 'large') root.dataset.textSize = 'large';
} catch {
  // No storage: the defaults.
}
