import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { sequelize } from '../../config/conexion-bd';
import { errorMiddleware } from '../../middlewares/error.middleware';
import { Cuidadora, Persona, Usuario } from '../../models';
import usuarioRouter from '../../routes/usuarios.route';
import { crearUsuarioFake } from '../helpers/modelos.mock';

// Integración: router + JWT + roles + validadores + controlador + servicio reales.
// Solo se reemplaza la base de datos (los modelos de Sequelize).
vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});

vi.mock('../../config/conexion-bd', async () => {
    const { crearConexionBdMock } = await import('../helpers/modelos.mock');
    return crearConexionBdMock();
});

const app = express();
app.use(express.json());
app.use('/api/usuarios', usuarioRouter);
app.use(errorMiddleware);

type CuentaFake = ReturnType<typeof crearUsuarioFake>;

let cuentas: Map<number, CuentaFake>;

const tokenDe = (cuenta: CuentaFake): string =>
    jwt.sign(
        { id: cuenta.id, persona_id: cuenta.persona_id, rol: cuenta.rol },
        process.env.JWT_SECRET as string
    );

const bearer = (cuenta: CuentaFake): string => `Bearer ${tokenDe(cuenta)}`;

const altaValida = {
    nombre: 'Ana',
    apellido: 'Pérez',
    dni: '30111222',
    email: 'ana@mail.com',
    password: 'password123',
    rol: 'cuidadora'
};

beforeAll(() => {
    // El middleware de errores imprime el error; se silencia para no ensuciar la salida.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterAll(() => {
    vi.restoreAllMocks();
});

beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    cuentas = new Map([
        [1, crearUsuarioFake({ id: 1, persona_id: 10, rol: 'administrador', email: 'admin@mail.com' })],
        [2, crearUsuarioFake({ id: 2, persona_id: 11, rol: 'secretaria', email: 'sec@mail.com' })],
        [3, crearUsuarioFake({ id: 3, persona_id: 12, rol: 'cuidadora', email: 'cuid@mail.com' })],
        [4, crearUsuarioFake({ id: 4, persona_id: 13, rol: 'familiar', email: 'fam@mail.com' })]
    ]);

    // Usuario.findByPk lo usan el middleware JWT, el de la secretaria y el servicio.
    vi.mocked(Usuario.findByPk).mockImplementation(
        (async (id: number) => cuentas.get(Number(id)) ?? null) as never
    );
    vi.mocked(sequelize.transaction).mockImplementation(
        (async (callback: (t: unknown) => unknown) => callback({})) as never
    );
});

const admin = () => cuentas.get(1) as CuentaFake;
const secretaria = () => cuentas.get(2) as CuentaFake;
const cuidadora = () => cuentas.get(3) as CuentaFake;

describe('autenticación y roles', () => {
    it('401 si no se envía el token', async () => {
        const respuesta = await request(app).get('/api/usuarios');

        expect(respuesta.status).toBe(401);
        expect(respuesta.body.mensaje).toBe('Token no proporcionado');
    });

    it('401 si el token es inválido', async () => {
        const respuesta = await request(app)
            .get('/api/usuarios')
            .set('Authorization', 'Bearer token-roto');

        expect(respuesta.status).toBe(401);
    });

    it('401 si la cuenta del token fue desactivada', async () => {
        admin().activo = false;

        const respuesta = await request(app)
            .get('/api/usuarios')
            .set('Authorization', bearer(admin()));

        expect(respuesta.status).toBe(401);
    });

    it('403 si el rol no tiene permiso (cuidadora)', async () => {
        const respuesta = await request(app)
            .get('/api/usuarios')
            .set('Authorization', bearer(cuidadora()));

        expect(respuesta.status).toBe(403);
        expect(Usuario.findAll).not.toHaveBeenCalled();
    });
});

describe('GET /api/usuarios', () => {
    it('el administrador ve todos los usuarios', async () => {
        vi.mocked(Usuario.findAll).mockResolvedValue([{ id: 1 }, { id: 3 }] as never);

        const respuesta = await request(app)
            .get('/api/usuarios')
            .set('Authorization', bearer(admin()));

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.usuarios).toEqual([{ id: 1 }, { id: 3 }]);
        expect(vi.mocked(Usuario.findAll).mock.calls[0][0]).not.toHaveProperty('where');
    });

    it('la secretaria solo recibe cuentas de cuidadoras', async () => {
        vi.mocked(Usuario.findAll).mockResolvedValue([{ id: 3 }] as never);

        const respuesta = await request(app)
            .get('/api/usuarios')
            .set('Authorization', bearer(secretaria()));

        expect(respuesta.status).toBe(200);
        expect(Usuario.findAll).toHaveBeenCalledWith(
            expect.objectContaining({ where: { rol: 'cuidadora' } })
        );
    });
});

describe('GET /api/usuarios/:id', () => {
    it('404 si el usuario no existe', async () => {
        const respuesta = await request(app)
            .get('/api/usuarios/999')
            .set('Authorization', bearer(admin()));

        expect(respuesta.status).toBe(404);
        expect(respuesta.body.mensaje).toBe('Usuario no encontrado');
    });

    it('la secretaria no puede ver a un familiar (403)', async () => {
        const respuesta = await request(app)
            .get('/api/usuarios/4')
            .set('Authorization', bearer(secretaria()));

        expect(respuesta.status).toBe(403);
    });
});

describe('POST /api/usuarios', () => {
    beforeEach(() => {
        vi.mocked(Usuario.findOne).mockResolvedValue(null);
        vi.mocked(Persona.findOne).mockResolvedValue(null);
        vi.mocked(Persona.create).mockResolvedValue({ id: 50 } as never);
        vi.mocked(Usuario.create).mockResolvedValue({
            id: 60,
            persona_id: 50,
            email: altaValida.email,
            password_hash: 'hash',
            rol: 'cuidadora',
            activo: true
        } as never);
    });

    it('201 crea el usuario y no expone el hash', async () => {
        const respuesta = await request(app)
            .post('/api/usuarios')
            .set('Authorization', bearer(admin()))
            .send(altaValida);

        expect(respuesta.status).toBe(201);
        expect(respuesta.body.mensaje).toBe('Usuario creado correctamente');
        expect(respuesta.body.usuario).toEqual({
            id: 60,
            persona_id: 50,
            email: 'ana@mail.com',
            rol: 'cuidadora',
            activo: true
        });
        expect(respuesta.body.usuario).not.toHaveProperty('password_hash');
        expect(Cuidadora.create).toHaveBeenCalledOnce();
    });

    it('la contraseña se guarda hasheada, nunca en texto plano', async () => {
        await request(app)
            .post('/api/usuarios')
            .set('Authorization', bearer(admin()))
            .send(altaValida);

        const guardado = vi.mocked(Usuario.create).mock.calls[0][0] as Record<string, unknown>;

        expect(guardado).not.toHaveProperty('password');
        expect(guardado.password_hash).not.toBe(altaValida.password);
    });

    it('400 si la contraseña es muy corta y no llega a la base', async () => {
        const respuesta = await request(app)
            .post('/api/usuarios')
            .set('Authorization', bearer(admin()))
            .send({ ...altaValida, password: '123' });

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.mensaje).toBe('La contraseña debe tener al menos 8 caracteres');
        expect(Persona.create).not.toHaveBeenCalled();
    });

    it('400 si el rol no es válido', async () => {
        const respuesta = await request(app)
            .post('/api/usuarios')
            .set('Authorization', bearer(admin()))
            .send({ ...altaValida, rol: 'superusuario' });

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.mensaje).toBe('El rol no es válido');
    });

    it('409 si el email ya está registrado', async () => {
        vi.mocked(Usuario.findOne).mockResolvedValue({ id: 99 } as never);

        const respuesta = await request(app)
            .post('/api/usuarios')
            .set('Authorization', bearer(admin()))
            .send(altaValida);

        expect(respuesta.status).toBe(409);
        expect(respuesta.body.mensaje).toBe('El email ya está registrado');
    });

    it('la secretaria puede crear cuidadoras', async () => {
        const respuesta = await request(app)
            .post('/api/usuarios')
            .set('Authorization', bearer(secretaria()))
            .send(altaValida);

        expect(respuesta.status).toBe(201);
    });

    it('la secretaria no puede crear otros roles (403)', async () => {
        const respuesta = await request(app)
            .post('/api/usuarios')
            .set('Authorization', bearer(secretaria()))
            .send({ ...altaValida, rol: 'familiar' });

        expect(respuesta.status).toBe(403);
        expect(Persona.create).not.toHaveBeenCalled();
    });
});

describe('PATCH /api/usuarios/:id/desactivar', () => {
    it('409 si intenta desactivar su propia cuenta', async () => {
        const respuesta = await request(app)
            .patch('/api/usuarios/1/desactivar')
            .set('Authorization', bearer(admin()));

        expect(respuesta.status).toBe(409);
        expect(admin().update).not.toHaveBeenCalled();
    });

    it('200 desactiva a otro usuario', async () => {
        const respuesta = await request(app)
            .patch('/api/usuarios/3/desactivar')
            .set('Authorization', bearer(admin()));

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.mensaje).toBe('Usuario desactivado correctamente');
        expect(respuesta.body.usuario.activo).toBe(false);
    });
});
