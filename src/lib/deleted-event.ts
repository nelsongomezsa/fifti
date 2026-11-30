/** Se avisa al borrar algo, para que un «Préstamo apuntado.» de antes no se quede en pantalla. */
export const DELETED = "fifti:deleted";
export const announceDelete = () => window.dispatchEvent(new Event(DELETED));
