import {Request, Response, NextFunction} from 'express';
import {LONGITUD_CODIGO} from '../utils/codigo-verificacion';

const emailValido = (email: unknown): email is string => {
    return typeof email === 'string' && email.includes('@');
};

export const validarVerificarEmail = (
    req: Request,
    res: Response,
    next: NextFunction
): void => {
    const {email, codigo} = req.body ?? {};

    if (!emailValido(email)) {
        res.status(400).json({
            mensaje: 'El email no es válido'
        });
        return;
    }

    const formatoCodigo = new RegExp(`^\\d{${LONGITUD_CODIGO}}$`);

    if (typeof codigo !== 'string' || !formatoCodigo.test(codigo)) {
        res.status(400).json({
            mensaje: `El código debe tener ${LONGITUD_CODIGO} dígitos`
        });
        return;
    }

    next();
};

export const validarReenviarCodigo = (
    req: Request,
    res: Response,
    next: NextFunction
): void => {
    const {email} = req.body ?? {};

    if (!emailValido(email)) {
        res.status(400).json({
            mensaje: 'El email no es válido'
        });
        return;
    }

    next();
};
