/**
 * Estilo de los campos de formulario. Va en un módulo sin «use client» a propósito: importado desde un archivo de
 * cliente, una pantalla de servidor recibe una función en vez del texto y el campo se queda sin estilo.
 */
export const inputClass =
  "min-h-12 w-full rounded-card border border-border bg-surface px-4 text-base text-ink placeholder:text-ink-3";
