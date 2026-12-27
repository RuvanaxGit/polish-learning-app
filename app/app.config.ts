// Theme of the Nuxt UI components, taken from the Figma prototype (D-30).
// Shape, size, and shadow live here so pages don't repeat them. Colour shades,
// the font, and the page background are in assets/css/main.css.

// Inputs, selects, and textareas: 44 px high in both sizes the app uses.
const field = {
  slots: { base: 'rounded-xl' },
  variants: {
    size: {
      md: { base: 'min-h-11 px-3.5 py-2.5', leading: 'ps-3.5', trailing: 'pe-3.5' },
      lg: { base: 'min-h-11 px-3.5 py-2.5', leading: 'ps-3.5', trailing: 'pe-3.5' },
    },
  },
  compoundVariants: [
    { leading: true, size: ['md' as const, 'lg' as const], class: 'ps-10.5' },
    { trailing: true, size: ['md' as const, 'lg' as const], class: 'pe-10.5' },
  ],
};

const menu = {
  ...field,
  slots: { ...field.slots, content: 'rounded-xl', item: 'before:rounded-lg' },
};

export default defineAppConfig({
  ui: {
    colors: {
      primary: 'indigo',
      neutral: 'slate',
      success: 'emerald',
      warning: 'amber',
      error: 'rose',
      info: 'sky',
    },

    button: {
      slots: { base: 'rounded-xl font-semibold' },
      variants: {
        size: {
          sm: { base: 'min-h-8 px-3' },
          md: { base: 'min-h-11 px-4 gap-2', leadingIcon: 'size-4.5', trailingIcon: 'size-4.5' },
          lg: { base: 'min-h-11 px-5' },
          xl: { base: 'min-h-12 px-6' },
        },
      },
      compoundVariants: [
        { color: 'primary', variant: 'solid', class: 'shadow-sm hover:bg-primary-700 active:bg-primary-700' },
        { color: 'error', variant: 'solid', class: 'bg-error-600 hover:bg-error-700 active:bg-error-700 disabled:bg-error-600' },
        { variant: 'link', class: 'px-2.5 font-medium' },
        { square: true, size: 'sm', class: 'min-w-8 justify-center p-1.5' },
        { square: true, size: ['md', 'lg'], class: 'min-w-11 justify-center p-2' },
      ],
    },

    card: {
      slots: {
        root: 'rounded-[22px] shadow-[0_4px_20px_rgba(15,23,42,.04)]',
        header: 'p-5 sm:px-7',
        body: 'p-5 sm:p-7',
        footer: 'p-5 sm:px-7',
      },
    },

    input: field,
    textarea: field,
    select: menu,
    selectMenu: menu,
    inputNumber: {
      slots: { base: 'rounded-xl' },
      variants: { size: { md: 'min-h-11', lg: 'min-h-11' } },
      compoundVariants: [
        { decrement: true, size: ['md', 'lg'], class: 'ps-12' },
        { increment: true, size: ['md', 'lg'], class: 'pe-12' },
      ],
    },

    radioGroup: {
      variants: { variant: { card: { item: 'rounded-xl' } } },
    },

    badge: {
      variants: {
        size: {
          sm: { base: 'rounded-md px-2 py-1 text-[11px]/4' },
          md: { base: 'px-2.5' },
        },
      },
      // Amber text needs a lighter tint than the default to reach 4.5:1.
      compoundVariants: [
        { color: 'warning', variant: ['soft', 'subtle'], class: 'bg-warning-50' },
      ],
    },

    alert: {
      slots: { root: 'rounded-2xl', description: 'opacity-100' },
      compoundVariants: [
        { color: 'warning', variant: ['soft', 'subtle'], class: { root: 'bg-warning-50 text-warning-800' } },
      ],
    },

    // Above the mobile tab bar.
    toaster: {
      compoundVariants: [
        { position: 'bottom-right', class: { viewport: 'max-lg:bottom-24' } },
      ],
    },

    modal: {
      slots: {
        overlay: 'bg-slate-950/25 backdrop-blur-[2px]',
        // Room for the close button, which is 44 px here.
        wrapper: 'pe-9',
        close: 'top-2.5 end-2.5',
      },
      variants: {
        fullscreen: { false: { content: 'rounded-[22px] shadow-2xl' } },
      },
    },
    slideover: {
      slots: { overlay: 'bg-slate-950/25 backdrop-blur-[2px]' },
    },
    dropdownMenu: {
      slots: { content: 'rounded-xl', item: 'before:rounded-lg' },
    },
  },
});
