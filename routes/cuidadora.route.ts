
import {Router} from 'express';
import {crear, obtener, listar, reporte, actualizar, eliminar} from '../controllers/cuidadora.controller';
import {verificarToken} from '../middlewares/auth.middleware';
import {verificarRol} from '../middlewares/rol.middleware';
import {validarCuidadora} from '../validators/cuidadora.validator';

const router = Router();

router.post('/', verificarToken, verificarRol('administrador', 'secretaria'), validarCuidadora, crear);
router.get('/', verificarToken, verificarRol('administrador', 'secretaria'), listar);
router.get('/reporte', verificarToken, verificarRol('administrador', 'secretaria'), reporte);
router.get('/:id', verificarToken, verificarRol('administrador', 'secretaria'), obtener);
router.put('/:id', verificarToken, verificarRol('administrador', 'secretaria'), validarCuidadora, actualizar);
router.delete('/:id', verificarToken, verificarRol('administrador'), eliminar);

export default router;
