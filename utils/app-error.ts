export class AppError extends Error {
    public statusCode: number;
    public codigo?: string;

    constructor(
        mensaje: string,
        statusCode: number,
        codigo?: string
    ) {
        super(mensaje);

        this.name = 'AppError';
        this.statusCode = statusCode;
        this.codigo = codigo;

        Object.setPrototypeOf(
            this,
            AppError.prototype
        );
    }
}
