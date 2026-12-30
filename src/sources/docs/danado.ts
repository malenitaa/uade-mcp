// Las librerías que abren documentos fallan en inglés ("Invalid PDF structure."). Para quien pregunta es
// siempre lo mismo: el archivo no se puede abrir. El error original queda en `cause` y su tipo, en `name`:
// es lo que va en los reportes.
export class ArchivoDanadoError extends Error {
  constructor(cause: unknown) {
    super('El archivo está dañado, tiene contraseña o no es del tipo que dice su nombre', { cause });
    if (cause instanceof Error) this.name = cause.name;
  }
}
