import {AppError} from './app-error';

/** Helpers para leer y validar parámetros de query string (lanzan AppError 400). */

export const leerTexto = (valor: unknown): string | undefined => {
    if (valor === undefined || valor === null) {
        return undefined;
    }

    const texto = String(valor).trim();

    return texto === '' ? undefined : texto;
};

export const leerBooleano = (valor: unknown, nombre: string): boolean | undefined => {
    if (valor === undefined) {
        return undefined;
    }

    const texto = String(valor).toLowerCase();

    if (texto !== 'true' && texto !== 'false') {
        throw new AppError(`El parámetro ${nombre} debe ser true o false`, 400);
    }

    return texto === 'true';
};

export const leerEnteroPositivo = (valor: unknown, nombre: string): number | undefined => {
    if (valor === undefined) {
        return undefined;
    }

    const numero = Number(valor);

    if (!Number.isInteger(numero) || numero <= 0) {
        throw new AppError(`${nombre} debe ser un entero positivo`, 400);
    }

    return numero;
};

export const leerOrden = (valor: unknown, porDefecto: 'ASC' | 'DESC' = 'ASC'): 'ASC' | 'DESC' => {
    const texto = String(valor ?? porDefecto).toUpperCase();

    if (texto !== 'ASC' && texto !== 'DESC') {
        throw new AppError('El parámetro order debe ser ASC o DESC', 400);
    }

    return texto;
};

export const leerFecha = (valor: unknown, nombre: string): string | undefined => {
    if (valor === undefined) {
        return undefined;
    }

    const texto = String(valor);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(texto) || Number.isNaN(Date.parse(texto))) {
        throw new AppError(`${nombre} debe tener el formato YYYY-MM-DD`, 400);
    }

    return texto;
};

/** Arma un texto legible con los filtros aplicados (para el encabezado del PDF). */
export const describirFiltros = (filtros: Record<string, unknown>): string | undefined => {
    const partes = Object.entries(filtros)
        .filter(([, valor]) => valor !== undefined && valor !== '')
        .map(([clave, valor]) => `${clave}=${String(valor)}`);

    return partes.length > 0 ? partes.join(', ') : undefined;
};

export const LIMITE_REPORTE = 10000;
