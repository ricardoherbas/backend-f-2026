import {Request, Response, NextFunction} from 'express';
import {AppError} from '../utils/app-error';

const URL_VERIFICACION = 'https://www.google.com/recaptcha/api/siteverify';

interface RespuestaRecaptcha {
    success: boolean;
    'error-codes'?: string[];
}

/**
 * Valida el token de Google reCAPTCHA (v2) que manda el front en el campo
 * `captcha_token` del body. Falla cerrado: si no hay clave configurada o
 * Google no responde, la petición se rechaza.
 */
export const verificarCaptcha = async (
    req: Request,
    _res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        const secreto = process.env.RECAPTCHA_SECRET_KEY?.trim();

        if (!secreto) {
            throw new AppError(
                'El servidor no tiene configurado reCAPTCHA',
                500
            );
        }

        const token = req.body?.captcha_token;

        if (!token || typeof token !== 'string') {
            throw new AppError(
                'Completá el reCAPTCHA para continuar',
                400
            );
        }

        let datos: RespuestaRecaptcha;

        try {
            const respuesta = await fetch(URL_VERIFICACION, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                },
                body: new URLSearchParams({
                    secret: secreto,
                    response: token
                }),
                signal: AbortSignal.timeout(5000)
            });

            datos = (await respuesta.json()) as RespuestaRecaptcha;
        } catch {
            throw new AppError(
                'No se pudo verificar el reCAPTCHA. Intentá de nuevo',
                503
            );
        }

        if (!datos.success) {
            throw new AppError(
                'El reCAPTCHA no es válido o expiró. Intentá de nuevo',
                400
            );
        }

        next();
    } catch (error) {
        next(error);
    }
};
