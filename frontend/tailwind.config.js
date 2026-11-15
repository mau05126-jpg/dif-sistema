/** @type {import('tailwindcss').Config} */
// Color/typography/spacing tokens below are ported verbatim from the Google
// Stitch design system behind the "01 - Acceso al Sistema (Login)",
// "02 - Dashboard Principal" and "03 - Gestión de Beneficiarios" mockups, so
// the JSX can reuse the mockups' own utility class names almost unchanged.
import defaultTheme from 'tailwindcss/defaultTheme';

// Tipografía institucional: Nunito (Google Fonts, cargada en index.html) para todo
// el texto; JetBrains Mono se conserva solo en los tokens data-mono-* (CURP, CCT,
// folios), donde el ancho fijo mantiene alineados los caracteres.
const NUNITO = ['Nunito', ...defaultTheme.fontFamily.sans];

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
        'status-danger': '#B3261E',
        'on-background': '#1b1c1c',
        'on-tertiary': '#ffffff',
        'secondary-container': '#ff579c',
        'border-subtle': '#E2DCD5',
        'on-surface-variant': '#574145',
        'on-secondary-container': '#610031',
        'tertiary-fixed': '#ffddb8',
        'primary-container': '#8c1642',
        'on-primary': '#ffffff',
        'surface-container-low': '#f6f3f2',
        'outline-variant': '#ddbfc4',
        'primary-fixed': '#ffd9df',
        'secondary-fixed': '#ffd9e2',
        'status-warning': '#A35C00',
        'tertiary-container': '#634214',
        'on-tertiary-fixed': '#2a1700',
        'on-surface': '#1b1c1c',
        'surface-tint': '#aa2f58',
        'inverse-on-surface': '#f3f0ef',
        surface: '#fcf9f8',
        'border-strong': '#B8AEA5',
        'on-primary-container': '#ff9ab2',
        'on-tertiary-fixed-variant': '#614012',
        'deep-wine-dark': '#5C0C2B',
        'on-error-container': '#93000a',
        tertiary: '#492c01',
        'on-secondary': '#ffffff',
        'status-success': '#1B6E3E',
        'surface-container': '#f0eded',
        'surface-container-high': '#eae7e7',
        outline: '#8a7175',
        'on-tertiary-container': '#dfb078',
        'inverse-primary': '#ffb1c2',
        'inverse-surface': '#303030',
        'surface-neutral': '#F2F2F2',
        secondary: '#b51663',
        'on-secondary-fixed': '#3e001e',
        'on-primary-fixed': '#3f0018',
        error: '#ba1a1a',
        'gold-hover': '#A67C47',
        'warm-sand': '#D9BFA0',
        'on-secondary-fixed-variant': '#8e004b',
        'pure-white': '#FFFFFF',
        background: '#fcf9f8',
        'surface-bright': '#fcf9f8',
        'error-container': '#ffdad6',
        'on-error': '#ffffff',
        'secondary-fixed-dim': '#ffb0c8',
        'on-primary-fixed-variant': '#8a1440',
        'surface-container-highest': '#e4e2e1',
        'surface-dim': '#dcd9d9',
        'surface-variant': '#e4e2e1',
        'primary-fixed-dim': '#ffb1c2',
        'status-info': '#0D5E8A',
        'tertiary-fixed-dim': '#eebe85',
        primary: '#69002d',
        'surface-container-lowest': '#ffffff',
      },
      // NOTE: the mockups' own exported config also redefines borderRadius.full
      // to 0.75rem, but their rendered screenshots show true circles (avatars,
      // status dots) — so that one key is intentionally left at Tailwind's
      // default 9999px here to match what the screenshots actually show.
      borderRadius: {
        DEFAULT: '0.125rem',
        lg: '0.25rem',
        xl: '0.5rem',
      },
      spacing: {
        margin: '2rem',
        'gutter-mobile': '0.75rem',
        'space-xl': '2rem',
        'margin-mobile': '1rem',
        'space-md': '1rem',
        'space-sm': '0.5rem',
        'space-xs': '0.25rem',
        'space-lg': '1.5rem',
        gutter: '1.5rem',
      },
      fontFamily: {
        sans: NUNITO,
        'label-md': NUNITO,
        'body-sm': NUNITO,
        'data-mono-sm': ['JetBrains Mono'],
        'headline-md': NUNITO,
        'body-lg': NUNITO,
        'data-mono-lg': ['JetBrains Mono'],
        'headline-xl-mobile': NUNITO,
        'data-mono-md': ['JetBrains Mono'],
        'headline-xl': NUNITO,
        'headline-sm': NUNITO,
        'label-sm': NUNITO,
        'headline-lg': NUNITO,
        'headline-lg-mobile': NUNITO,
        'body-md': NUNITO,
      },
      fontSize: {
        'label-md': ['13px', { lineHeight: '16px', letterSpacing: '0.02em', fontWeight: '600' }],
        'body-sm': ['13px', { lineHeight: '18px', letterSpacing: '0.01em', fontWeight: '400' }],
        'data-mono-sm': ['11px', { lineHeight: '14px', letterSpacing: '0.02em', fontWeight: '400' }],
        'headline-md': ['24px', { lineHeight: '32px', letterSpacing: '0em', fontWeight: '600' }],
        'body-lg': ['18px', { lineHeight: '28px', letterSpacing: '0em', fontWeight: '400' }],
        'data-mono-lg': ['16px', { lineHeight: '22px', letterSpacing: '0.05em', fontWeight: '600' }],
        'headline-xl-mobile': ['30px', { lineHeight: '36px', letterSpacing: '-0.01em', fontWeight: '700' }],
        'data-mono-md': ['13px', { lineHeight: '18px', letterSpacing: '0.04em', fontWeight: '500' }],
        'headline-xl': ['40px', { lineHeight: '48px', letterSpacing: '-0.02em', fontWeight: '700' }],
        'headline-sm': ['20px', { lineHeight: '28px', letterSpacing: '0em', fontWeight: '600' }],
        'label-sm': ['11px', { lineHeight: '14px', letterSpacing: '0.04em', fontWeight: '600' }],
        'headline-lg': ['32px', { lineHeight: '40px', letterSpacing: '-0.01em', fontWeight: '600' }],
        'headline-lg-mobile': ['24px', { lineHeight: '32px', letterSpacing: '0em', fontWeight: '600' }],
        'body-md': ['15px', { lineHeight: '22px', letterSpacing: '0em', fontWeight: '400' }],
      },
      boxShadow: {
        xs: '0 1px 2px rgba(0,0,0,0.05)',
      },
      keyframes: {
        'fade-up': {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        shake: {
          '0%, 100%': { transform: 'translateX(0)' },
          '25%': { transform: 'translateX(-4px)' },
          '75%': { transform: 'translateX(4px)' },
        },
      },
      animation: {
        'fade-up': 'fade-up 350ms ease-out both',
        shake: 'shake 250ms ease-in-out',
      },
    },
  },
  plugins: [],
};
