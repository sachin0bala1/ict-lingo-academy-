// Tailwind CSS v3.4.17 config for the standalone CLI (tools/build-css.sh).
// theme/darkMode copied verbatim from the inline `tailwind.config = {...}` block
// that the legacy index.html passed to the Play CDN (tag v0-legacy).
// `content` lists every file that contains class names. Class names must appear
// as complete literal strings (no `text-${color}-400`), or go in `safelist`.
module.exports = {
  content: [
    './index.html',
    './src/**/*.js',
    './content/**/*.json',
  ],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
      colors: {
        terminal: {
          canvas: '#0B0E14',
          surface: '#131822',
          elevated: '#1C2331',
          border: '#262F40',
        }
      }
    }
  }
};
