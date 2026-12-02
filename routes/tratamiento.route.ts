import {Router} from 'express';
import {crear, obtener, listar, reporte, actualizar, eliminar} from '../controllers/tratamiento.controller';
import {verificarToken} from '../middlewares/auth.middleware';
import {verificarRol} from '../middlewares/rol.middleware';
import {validarTratamiento} from '../validators/tratamiento.validator';

const router = Router();

router.post('/', verificarToken, verificarRol('administrador', 'secretaria'), validarTratamiento, crear);
router.get('/', verificarToken, verificarRol('administrador', 'secretaria', 'cuidadora', 'familiar'), listar);
router.get('/reporte', verificarToken, verificarRol('administrador', 'secretaria', 'cuidadora', 'familiar'), reporte);
router.get('/:id', verificarToken, verificarRol('administrador', 'secretaria', 'cuidadora', 'familiar'), obtener);
router.put('/:id', verificarToken, verificarRol('administrador', 'secretaria'), validarTratamiento, actualizar);
router.delete('/:id', verificarToken, verificarRol('administrador'), eliminar);

export default router;