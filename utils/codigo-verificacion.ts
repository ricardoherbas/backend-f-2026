import crypto from 'crypto';

export const LONGITUD_CODIGO = 6;
export const MINUTOS_VIGENCIA_CODIGO = 15;
export const MAX_INTENTOS_CODIGO = 5;
export const ESPERA_REENVIO_SEGUNDOS = 60;

/** Código numérico de 6 dígitos generado con un RNG criptográfico. */
export const generarCodigoNumerico = (): string => {
    return crypto
        .randomInt(0, 10 ** LONGITUD_CODIGO)
        .toString()
        .padStart(LONGITUD_CODIGO, '0');
};

const obtenerClave = (): string => {
    const secreto = process.env.JWT_SECRET;

    if (!secreto) {
        throw new Error('JWT_SECRET no configurado');
    }

    return secreto;
};

/**
 * Un código de 6 dígitos tiene solo un millón de combinaciones, así que un
 * SHA-256 simple se podría revertir al instante. Se usa HMAC con una clave
 * del servidor para que la base de datos sola no alcance para recuperarlo.
 */
export const hashearCodigo = (codigo: string): string => {
    return crypto
        .createHmac('sha256', obtenerClave())
        .update(codigo)
        .digest('hex');
};

export const codigoCoincide = (
    codigoIngresado: string,
    hashGuardado: string
): boolean => {
    const calculado = Buffer.from(hashearCodigo(codigoIngresado), 'hex');
    const guardado = Buffer.from(hashGuardado, 'hex');

    return (
        calculado.length === guardado.length &&
        crypto.timingSafeEqual(calculado, guardado)
    );
};

export const calcularExpiracion = (): Date => {
    return new Date(Date.now() + MINUTOS_VIGENCIA_CODIGO * 60 * 1000);
};
