import { beforeEach, describe, expect, it, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

import { Usuario } from '../../models';
import { iniciarSesion } from '../../services/auth.service';
import { AppError } from '../../utils/app-error';
import { capturarError, crearUsuarioFake } from '../helpers/modelos.mock';

vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});

vi.mock('../../config/conexion-bd', async () => {
    const { crearConexionBdMock } = await import('../helpers/modelos.mock');
    return crearConexionBdMock();
});

// El envío de correos no forma parte de estos tests.
vi.mock('../../services/email.service', () => ({
    enviarCorreo: vi.fn()
}));

vi.mock('bcryptjs', () => ({
    default: { hash: vi.fn(), compare: vi.fn() }
}));

const datos = { email: 'ana@mail.com', password: 'password123' };

const usuarioVerificado = (extra: Record<string, unknown> = {}) => ({
    ...crearUsuarioFake({ id: 7, persona_id: 70, rol: 'secretaria', email: datos.email }),
    password_hash: 'hash-guardado',
    email_verificado: true,
    ...extra
});

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(bcrypt.compare).mockResolvedValue(true as never);
});

describe('iniciarSesion', () => {
    it('devuelve un token JWT válido y los datos públicos del usuario', async () => {
        vi.mocked(Usuario.findOne).mockResolvedValue(usuarioVerificado() as never);

        const resultado = await iniciarSesion(datos);

        const payload = jwt.verify(resultado.token, process.env.JWT_SECRET as string) as jwt.JwtPayload;

        expect(payload).toMatchObject({ id: 7, persona_id: 70, rol: 'secretaria' });
        expect(payload.exp).toBeDefined();
        expect(resultado.usuario).toEqual({
            id: 7,
            persona_id: 70,
            email: datos.email,
            rol: 'secretaria',
            activo: true
        });
        expect(resultado.usuario).not.toHaveProperty('password_hash');
    });

    it('busca al usuario por email y compara contra el hash guardado', async () => {
        vi.mocked(Usuario.findOne).mockResolvedValue(usuarioVerificado() as never);

        await iniciarSesion(datos);

        expect(Usuario.findOne).toHaveBeenCalledWith({ where: { email: datos.email } });
        expect(bcrypt.compare).toHaveBeenCalledWith(datos.password, 'hash-guardado');
    });

    it('responde 401 con mensaje genérico si el email no existe', async () => {
        vi.mocked(Usuario.findOne).mockResolvedValue(null);

        const error = await capturarError(iniciarSesion(datos));

        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).statusCode).toBe(401);
        expect((error as AppError).message).toBe('Email o contraseña incorrectos');
    });

    it('responde 403 si la cuenta está inactiva', async () => {
        vi.mocked(Usuario.findOne).mockResolvedValue(usuarioVerificado({ activo: false }) as never);

        const error = await capturarError(iniciarSesion(datos));

        expect((error as AppError).statusCode).toBe(403);
        expect(bcrypt.compare).not.toHaveBeenCalled();
    });

    it('responde 401 con el mismo mensaje si la contraseña es incorrecta', async () => {
        vi.mocked(Usuario.findOne).mockResolvedValue(usuarioVerificado() as never);
        vi.mocked(bcrypt.compare).mockResolvedValue(false as never);

        const error = await capturarError(iniciarSesion(datos));

        expect((error as AppError).statusCode).toBe(401);
        expect((error as AppError).message).toBe('Email o contraseña incorrectos');
    });

    it('responde 403 con código EMAIL_NO_VERIFICADO si el email no fue verificado', async () => {
        vi.mocked(Usuario.findOne).mockResolvedValue(
            usuarioVerificado({ email_verificado: false }) as never
        );

        const error = await capturarError(iniciarSesion(datos));

        expect((error as AppError).statusCode).toBe(403);
        expect((error as AppError).codigo).toBe('EMAIL_NO_VERIFICADO');
    });

    it('falla si JWT_SECRET no está configurado', async () => {
        vi.mocked(Usuario.findOne).mockResolvedValue(usuarioVerificado() as never);
        const secretoOriginal = process.env.JWT_SECRET;
        delete process.env.JWT_SECRET;

        try {
            const error = await capturarError(iniciarSesion(datos));

            expect((error as Error).message).toBe('JWT_SECRET no configurado');
        } finally {
            process.env.JWT_SECRET = secretoOriginal;
        }
    });
});
