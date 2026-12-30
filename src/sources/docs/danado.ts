// Las librerías que abren documentos fallan en inglés ("Invalid PDF structure."). Para quien pregunta es
// siempre lo mismo: el archivo no se puede abrir. El error original queda en `cause`.
export function archivoDanado(cause: unknown): Error {
  return new Error('El archivo está dañado, tiene contraseña o no es del tipo que dice su nombre', { cause });
}
