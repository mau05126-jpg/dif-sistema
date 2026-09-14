/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  corePlugins: {
    // The legacy pages (Casos, BeneficiarioForm, BeneficiarioDetalle, CasoForm) rely on
    // plain CSS in styles/global.css with native element defaults. Disabling Preflight
    // keeps Tailwind additive instead of resetting those pages' look.
    preflight: false,
  },
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: '#0066CC',
          hover: '#0052a3',
          active: '#004080',
          light: '#EDF5FF',
        },
        success: {
          DEFAULT: '#28a745',
          hover: '#1e7e34',
          light: '#E8F5E9',
        },
        danger: {
          DEFAULT: '#dc3545',
          hover: '#bd2130',
          light: '#F8D7DA',
        },
        warning: {
          DEFAULT: '#fd7e14',
          light: '#FFF3CD',
        },
      },
      fontFamily: {
        sans: ['"Public Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        card: '0 1px 3px rgba(0, 64, 128, 0.06), 0 1px 2px rgba(0, 0, 0, 0.04)',
      },
    },
  },
  plugins: [],
};
