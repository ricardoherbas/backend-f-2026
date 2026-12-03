
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import {Usuario, Persona, Familiar, VinculoFamiliar, TokenRecuperacion, VerificacionEmail} from '../models';
import {DatosRegistroFamiliar, DatosLogin} from '../interfaces/auth.interface';
import {enviarCorreo} from './email.service';
import {sequelize} from '../config/conexion-bd';
import {AppError} from '../utils/app-error';
import {
    generarCodigoNumerico,
    hashearCodigo,
    codigoCoincide,
    calcularExpiracion,
    MINUTOS_VIGENCIA_CODIGO,
    MAX_INTENTOS_CODIGO,
    ESPERA_REENVIO_SEGUNDOS
} from '../utils/codigo-verificacion';

const enviarCodigoPorCorreo = async (
    email: string,
    codigo: string
): Promise<void> => {
    await enviarCorreo({
        para: email,
        asunto: 'Tu código de verificación',
        texto: [
            'Tu código de verificación es:',
            '',
            codigo,
            '',
            `El código vence en ${MINUTOS_VIGENCIA_CODIGO} minutos.`,
            'Si no creaste una cuenta, podés ignorar este correo.'
        ].join('\n'),
        html: `<h2>Verificá tu email</h2><p>Tu código de verificación es:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${codigo}</p><p>El código vence en ${MINUTOS_VIGENCIA_CODIGO} minutos.</p><p>Si no creaste una cuenta, ignorá este correo.</p>`
    });
};

export const registrarFamiliar = async (datos: DatosRegistroFamiliar) => {
    const passwordHash = await bcrypt.hash(datos.password, 10);
    const codigo = generarCodigoNumerico();

    const usuario = await sequelize.transaction(async (transaction) => {
        const vinculo = await VinculoFamiliar.findOne({
            where: {
                codigo_vinculacion: datos.codigo_vinculacion,
                codigo_usado: false,
                activo: true
            },
            transaction,
            lock: transaction.LOCK.UPDATE
        });

        if (!vinculo) {
            throw new AppError(
                'El código de vinculación no es válido o ya fue utilizado',
                400
            );
        }

        if (new Date(vinculo.expira_en).getTime() <= Date.now()) {
            throw new AppError(
                'El código de vinculación ha expirado',
                410
            );
        }

        const familiar = await Familiar.findByPk(
            vinculo.familiar_id,
            {transaction}
        );

        if (!familiar) {
            throw new AppError(
                'El familiar no existe',
                404
            );
        }

        const usuarioExistente = await Usuario.findOne({
            where: {
                persona_id: familiar.persona_id
            },
            transaction,
            lock: transaction.LOCK.UPDATE
        });

        if (usuarioExistente) {
            if (usuarioExistente.email_verificado) {
                throw new AppError(
                    'El familiar ya tiene una cuenta registrada',
                    409
                );
            }

            // Cuenta que nunca verificó su email (por ejemplo, se equivocó al
            // escribirlo): se reemplaza por el nuevo intento de registro.
            await usuarioExistente.destroy({transaction});
        }

        const emailExistente = await Usuario.findOne({
            where: {
                email: datos.email
            },
            transaction,
            lock: transaction.LOCK.UPDATE
        });

        if (emailExistente) {
            if (emailExistente.email_verificado) {
                throw new AppError(
                    'El email ya está registrado',
                    409
                );
            }

            await emailExistente.destroy({transaction});
        }

        const nuevoUsuario = await Usuario.create({
            persona_id: familiar.persona_id,
            email: datos.email,
            password_hash: passwordHash,
            rol: 'familiar',
            activo: true,
            email_verificado: false
        }, {transaction});

        // El código de vinculación se marca como usado recién al verificar el
        // email (ver verificarEmail), así que acá solo se guarda a cuál pertenece.
        await VerificacionEmail.create({
            usuario_id: nuevoUsuario.id,
            vinculo_id: vinculo.id,
            codigo_hash: hashearCodigo(codigo),
            expira_en: calcularExpiracion()
        }, {transaction});

        return nuevoUsuario;
    });

    try {
        await enviarCodigoPorCorreo(usuario.email, codigo);
    } catch (error) {
        console.error(error);

        // Sin correo no hay forma de verificar: se elimina la cuenta pendiente
        // (el código de vinculación sigue disponible) para que pueda reintentar.
        await usuario.destroy();

        throw new AppError(
            'No se pudo enviar el correo de verificación. Intentá de nuevo más tarde',
            503
        );
    }

    return {
        mensaje: 'Te enviamos un código de verificación a tu email',
        email: usuario.email
    };
};

export const iniciarSesion = async (datos: DatosLogin) => {
    const usuario = await Usuario.findOne({
        where: {
            email: datos.email
        }
    });

    if (!usuario) {
        throw new AppError(
            'Email o contraseña incorrectos',
            401
        );
    }

    if (!usuario.activo) {
        throw new AppError(
            'El usuario está inactivo',
            403
        );
    }

    const passwordCorrecta = await bcrypt.compare(
        datos.password,
        usuario.password_hash
    );

    if (!passwordCorrecta) {
        throw new AppError(
            'Email o contraseña incorrectos',
            401
        );
    }

    if (!usuario.email_verificado) {
        throw new AppError(
            'Tenés que verificar tu email antes de iniciar sesión',
            403,
            'EMAIL_NO_VERIFICADO'
        );
    }

    const secreto = process.env.JWT_SECRET;

    if (!secreto) {
        throw new Error(
            'JWT_SECRET no configurado'
        );
    }

    const token = jwt.sign(
        {
            id: usuario.id,
            persona_id: usuario.persona_id,
            rol: usuario.rol
        },
        secreto,
        {expiresIn: '2h'}
    );

    return {
        token,
        usuario: {
            id: usuario.id,
            persona_id: usuario.persona_id,
            email: usuario.email,
            rol: usuario.rol,
            activo: usuario.activo
        }
    };
};

export const obtenerPerfil = async (usuarioId: number) => {
    const usuario = await Usuario.findByPk(usuarioId, {
        attributes: [
            'id',
            'persona_id',
            'email',
            'rol',
            'activo',
            'creado_en',
            'actualizado_en'
        ],
        include: [
            {
                model: Persona,
                as: 'persona'
            }
        ]
    });

    if (!usuario) {
        throw new AppError(
            'Usuario no encontrado',
            404
        );
    }

    return usuario;
};

export const solicitarRecuperacionPassword = async (email: string) => {
    const respuesta = {
        mensaje: 'Si existe una cuenta con ese email, recibirás instrucciones para recuperar tu contraseña'
    };

    const usuario = await Usuario.findOne({
        where: {
            email,
            activo: true
        }
    });

    if (!usuario) {
        return respuesta;
    }

    const tokenOriginal = crypto.randomBytes(32).toString('hex');

    const tokenHash = crypto.createHash('sha256')
        .update(tokenOriginal)
        .digest('hex');

    const frontendUrl = process.env.FRONTEND_URL;

    if (!frontendUrl) {
        throw new Error(
            'FRONTEND_URL no configurada'
        );
    }

    const enlace = new URL(
        '/restablecer-password',
        frontendUrl
    );

    enlace.searchParams.set(
        'token',
        tokenOriginal
    );

    const expiraEn = new Date(
        Date.now() + 15 * 60 * 1000
    );

    await sequelize.transaction(async (transaction) => {
        await TokenRecuperacion.update(
            {usado: true},
            {
                where: {
                    usuario_id: usuario.id,
                    usado: false
                },
                transaction
            }
        );

        await TokenRecuperacion.create({
            usuario_id: usuario.id,
            token_hash: tokenHash,
            expira_en: expiraEn,
            usado: false
        }, {transaction});
    });

    try {
        await enviarCorreo({
            para: usuario.email,
            asunto: 'Recuperación de contraseña',
            texto: [
                'Recibimos una solicitud para restablecer tu contraseña.',
                '',
                `Ingresá al siguiente enlace para continuar: ${enlace.toString()}`,
                '',
                'El enlace vence en 15 minutos.',
                'Si no solicitaste este cambio, podés ignorar este correo.'
            ].join('\n'),
            html: `<h2>Recuperación de contraseña</h2><p>Recibimos una solicitud para restablecer tu contraseña.</p><p><a href="${enlace.toString()}">Restablecer contraseña</a></p><p>El enlace vence en 15 minutos.</p><p>Si no solicitaste este cambio, ignorá este correo.</p>`
        });
    } catch {
        await TokenRecuperacion.update(
            {usado: true},
            {
                where: {
                    usuario_id: usuario.id,
                    token_hash: tokenHash,
                    usado: false
                }
            }
        );

        throw new Error(
            'No se pudo enviar el correo de recuperación'
        );
    }

    return respuesta;
};

export const restablecerPassword = async (
    token: string,
    nuevaPassword: string
) => {
    if (!token || !nuevaPassword) {
        throw new AppError(
            'El token y la nueva contraseña son obligatorios',
            400
        );
    }

    if (nuevaPassword.length < 8) {
        throw new AppError(
            'La contraseña debe tener al menos 8 caracteres',
            400
        );
    }

    const tokenHash = crypto.createHash('sha256')
        .update(token)
        .digest('hex');

    const registro = await TokenRecuperacion.findOne({
        where: {
            token_hash: tokenHash,
            usado: false
        }
    });

    if (!registro) {
        throw new AppError(
            'El enlace de recuperación no es válido o ya fue utilizado',
            400
        );
    }

    if (new Date(registro.expira_en).getTime() <= Date.now()) {
        await TokenRecuperacion.update(
            {usado: true},
            {
                where: {
                    id: registro.id,
                    usado: false
                }
            }
        );

        throw new AppError(
            'El enlace de recuperación ha expirado',
            410
        );
    }

    await sequelize.transaction(async (transaction) => {
        const registroBloqueado = await TokenRecuperacion.findOne({
            where: {
                id: registro.id,
                usado: false
            },
            transaction,
            lock: transaction.LOCK.UPDATE
        });

        if (!registroBloqueado) {
            throw new AppError(
                'El enlace de recuperación no es válido o ya fue utilizado',
                400
            );
        }

        if (new Date(registroBloqueado.expira_en).getTime() <= Date.now()) {
            throw new AppError(
                'El enlace de recuperación ha expirado',
                410
            );
        }

        const usuario = await Usuario.findByPk(
            registroBloqueado.usuario_id,
            {transaction}
        );

        if (!usuario) {
            throw new AppError(
                'Usuario no encontrado',
                404
            );
        }

        usuario.password_hash = await bcrypt.hash(
            nuevaPassword,
            10
        );

        await usuario.save({transaction});

        registroBloqueado.usado = true;

        await registroBloqueado.save({transaction});

        await TokenRecuperacion.update(
            {usado: true},
            {
                where: {
                    usuario_id: usuario.id,
                    usado: false
                },
                transaction
            }
        );
    });

    return {
        mensaje: 'La contraseña se restableció correctamente'
    };
};

type ResultadoVerificacion =
    | {estado: 'ok'}
    | {estado: 'invalido'}
    | {estado: 'ya_verificado'}
    | {estado: 'vencido'}
    | {estado: 'incorrecto'; restantes: number};

export const verificarEmail = async (
    email: string,
    codigo: string
) => {
    // El resultado se decide dentro de la transacción pero los errores se
    // lanzan después: si se lanzaran adentro, el rollback borraría el conteo
    // de intentos fallidos.
    const resultado = await sequelize.transaction(
        async (transaction): Promise<ResultadoVerificacion> => {
            const usuario = await Usuario.findOne({
                where: {email},
                transaction,
                lock: transaction.LOCK.UPDATE
            });

            if (!usuario) {
                return {estado: 'invalido'};
            }

            if (usuario.email_verificado) {
                return {estado: 'ya_verificado'};
            }

            const verificacion = await VerificacionEmail.findOne({
                where: {
                    usuario_id: usuario.id,
                    usado: false
                },
                order: [['creado_en', 'DESC']],
                transaction,
                lock: transaction.LOCK.UPDATE
            });

            if (!verificacion) {
                return {estado: 'invalido'};
            }

            if (new Date(verificacion.expira_en).getTime() <= Date.now()) {
                verificacion.usado = true;

                await verificacion.save({transaction});

                return {estado: 'vencido'};
            }

            if (!codigoCoincide(codigo, verificacion.codigo_hash)) {
                verificacion.intentos += 1;

                const restantes = Math.max(
                    MAX_INTENTOS_CODIGO - verificacion.intentos,
                    0
                );

                if (restantes === 0) {
                    verificacion.usado = true;
                }

                await verificacion.save({transaction});

                return {estado: 'incorrecto', restantes};
            }

            usuario.email_verificado = true;

            await usuario.save({transaction});

            verificacion.usado = true;

            await verificacion.save({transaction});

            const vinculo = await VinculoFamiliar.findByPk(
                verificacion.vinculo_id,
                {
                    transaction,
                    lock: transaction.LOCK.UPDATE
                }
            );

            if (vinculo) {
                vinculo.codigo_usado = true;

                await vinculo.save({transaction});
            }

            return {estado: 'ok'};
        }
    );

    switch (resultado.estado) {
        case 'ok':
            return {
                mensaje: 'Email verificado correctamente. Ya podés iniciar sesión'
            };

        case 'ya_verificado':
            throw new AppError(
                'Tu email ya fue verificado. Podés iniciar sesión',
                409
            );

        case 'vencido':
            throw new AppError(
                'El código venció. Pedí uno nuevo',
                410
            );

        case 'incorrecto':
            throw new AppError(
                resultado.restantes > 0
                    ? `El código es incorrecto. Te ${resultado.restantes === 1 ? 'queda 1 intento' : `quedan ${resultado.restantes} intentos`}`
                    : 'El código es incorrecto y superaste los intentos permitidos. Pedí uno nuevo',
                400
            );

        default:
            throw new AppError(
                'El código es incorrecto o ya venció. Pedí uno nuevo',
                400
            );
    }
};

export const reenviarCodigoVerificacion = async (email: string) => {
    // Siempre la misma respuesta, exista o no la cuenta, para no revelar qué
    // emails están registrados.
    const respuesta = {
        mensaje: 'Si tu email está pendiente de verificación, te enviamos un nuevo código. Si lo pediste hace menos de un minuto, esperá un momento antes de volver a intentar'
    };

    const usuario = await Usuario.findOne({
        where: {
            email,
            email_verificado: false
        }
    });

    if (!usuario) {
        return respuesta;
    }

    const ultima = await VerificacionEmail.findOne({
        where: {usuario_id: usuario.id},
        order: [['creado_en', 'DESC']]
    });

    if (!ultima) {
        return respuesta;
    }

    const msDesdeUltimoEnvio =
        Date.now() - new Date(ultima.creado_en).getTime();

    if (msDesdeUltimoEnvio < ESPERA_REENVIO_SEGUNDOS * 1000) {
        return respuesta;
    }

    const codigo = generarCodigoNumerico();

    await sequelize.transaction(async (transaction) => {
        await VerificacionEmail.update(
            {usado: true},
            {
                where: {
                    usuario_id: usuario.id,
                    usado: false
                },
                transaction
            }
        );

        await VerificacionEmail.create({
            usuario_id: usuario.id,
            vinculo_id: ultima.vinculo_id,
            codigo_hash: hashearCodigo(codigo),
            expira_en: calcularExpiracion()
        }, {transaction});
    });

    try {
        await enviarCodigoPorCorreo(usuario.email, codigo);
    } catch (error) {
        console.error(error);

        throw new AppError(
            'No se pudo enviar el correo de verificación. Intentá de nuevo más tarde',
            503
        );
    }

    return respuesta;
};
