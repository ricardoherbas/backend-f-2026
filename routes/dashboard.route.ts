import {Router} from 'express';
import {estadisticas} from '../controllers/dashboard.controller';
import {verificarToken} from '../middlewares/auth.middleware';
import {verificarRol} from '../middlewares/rol.middleware';

const router = Router();

router.get(
    '/estadisticas',
    verificarToken,
    verificarRol('administrador', 'secretaria', 'cuidadora', 'familiar'),
    estadisticas
);

export default router;
