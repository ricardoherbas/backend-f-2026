import { Router } from 'express';
import {
    registrar,
    login,
    perfil,
    solicitarRecuperacion,
    restablecer,
    verificarEmailControlador,
    reenviarCodigo
} from '../controllers/auth.controller';
import { verificarToken } from '../middlewares/auth.middleware';
import { verificarCaptcha } from '../middlewares/captcha.middleware';
import { validarRegistroFamiliar } from '../validators/registroFamiliar.validator';
import {
    validarVerificarEmail,
    validarReenviarCodigo
} from '../validators/verificacion.validator';

const router = Router();

// Primero se validan los datos (barato) y después el reCAPTCHA (consulta a Google).
router.post('/registro', validarRegistroFamiliar, verificarCaptcha, registrar);
router.post('/verificar-email', validarVerificarEmail, verificarEmailControlador);
router.post('/reenviar-codigo', validarReenviarCodigo, reenviarCodigo);
router.post('/login', verificarCaptcha, login);
router.get('/perfil', verificarToken, perfil);
router.post('/recuperar-password', solicitarRecuperacion);
router.post('/restablecer-password', restablecer);

export default router;
