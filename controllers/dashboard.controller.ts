import {Response, NextFunction} from 'express';
import {RequestAutenticado} from '../middlewares/auth.middleware';
import {obtenerEstadisticasInicio} from '../services/dashboard.service';

export const estadisticas = async (
    req: RequestAutenticado,
    res: Response,
    next: NextFunction
): Promise<void> => {
    try {
        if (!req.usuario) {
            res.status(401).json({mensaje: 'Usuario no autenticado'});
            return;
        }

        const resultado = await obtenerEstadisticasInicio(
            req.usuario.rol,
            req.usuario.persona_id
        );

        res.status(200).json(resultado);
    } catch (error) {
        next(error);
    }
};
