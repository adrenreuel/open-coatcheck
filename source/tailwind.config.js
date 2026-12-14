import animate from 'tailwindcss-animate'
/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ['class'],
  // hover styles only on devices that can really hover (mouse), so they never stick after a touch
  future: { hoverOnlyWhenSupported: true },
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: { DEFAULT: 'hsl(var(--primary))', foreground: 'hsl(var(--primary-foreground))' },
        secondary: { DEFAULT: 'hsl(var(--secondary))', foreground: 'hsl(var(--secondary-foreground))' },
        destructive: { DEFAULT: 'hsl(var(--destructive))', foreground: 'hsl(var(--destructive-foreground))' },
        muted: { DEFAULT: 'hsl(var(--muted))', foreground: 'hsl(var(--muted-foreground))' },
        accent: { DEFAULT: 'hsl(var(--accent))', foreground: 'hsl(var(--accent-foreground))' },
        popover: { DEFAULT: 'hsl(var(--popover))', foreground: 'hsl(var(--popover-foreground))' },
        card: { DEFAULT: 'hsl(var(--card))', foreground: 'hsl(var(--card-foreground))' },
        success: { DEFAULT: 'hsl(var(--success))', foreground: 'hsl(var(--success-foreground))' },
      },
      borderRadius: { lg: 'var(--radius)', md: 'calc(var(--radius) - 2px)', sm: 'calc(var(--radius) - 4px)' },
      keyframes: {
        pulsering: { '50%': { boxShadow: '0 0 0 8px hsl(var(--primary) / .35)' } },
        // home screen icons take turns: each moves in the first half of the cycle and rests in the second;
        // pick up starts half a cycle later, so only one arrow moves at a time
        nudgedown: { '0%, 50%, 100%': { transform: 'translateY(0)' }, '25%': { transform: 'translateY(3px)' } },
        nudgeup: { '0%, 50%, 100%': { transform: 'translateY(0)' }, '25%': { transform: 'translateY(-3px)' } },
        pulsetag: { '0%, 100%': { boxShadow: '0 0 0 2px #fff, 0 0 0 2px rgb(255 90 31 / .45)' }, '50%': { boxShadow: '0 0 0 2px #fff, 0 0 0 10px rgb(255 90 31 / .35)' } },
      },
      animation: { pulsering: 'pulsering 1s ease-in-out infinite', pulsetag: 'pulsetag 1s ease-in-out infinite', nudgedown: 'nudgedown 2.4s ease-in-out infinite', nudgeup: 'nudgeup 2.4s ease-in-out infinite -1.2s' },
    },
  },
  plugins: [animate],
}
