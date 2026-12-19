// Applies the saved theme before first paint so the page never flashes the
// wrong colors. Kept as a separate file (rather than inline) so the Content
// Security Policy in index.html can forbid inline script entirely. Vite emits
// this as a classic script at /analyzer/theme-init.js in development and builds.
const colors: Record<string, string> = { light: '#f3f6fa', dark: '#10141e', aurora: '#091e29', disco: '#20102e', inferno: '#1c0c0a', 'clown-poker': '#154b3e' };
let theme = 'dark';
try { theme = localStorage.getItem('theme') ?? theme; } catch { /* Storage is optional. */ }
if (!Object.hasOwn(colors, theme)) theme = 'dark';
document.documentElement.setAttribute('data-theme', theme);
document.documentElement.setAttribute('data-bs-theme', theme === 'light' ? 'light' : 'dark');
document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colors[theme]);
