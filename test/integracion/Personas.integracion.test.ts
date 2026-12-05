import { UniqueConstraintError } from 'sequelize';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Persona, Usuario } from '../../models';
import personaRouter from '../../routes/personas.route';
import { bearer, crearApp, crearCuentas, instalarSesiones, silenciarErrores, type Cuenta } from '../helpers/appIntegracion';
import { crearRegistroFake } from '../helpers/modelos.mock';

// Integración: router + JWT + roles + validador + controlador + servicio reales. Solo la base está simulada.
vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});
vi.mock('../../config/conexion-bd', async () => {
    const { crearConexionBdMock } = await import('../helpers/modelos.mock');
    return crearConexionBdMock();
});

const app = crearApp('/api/personas', personaRouter);

let cuentas: Map<number, Cuenta>;
const admin = () => cuentas.get(1) as Cuenta;
const secretaria = () => cuentas.get(2) as Cuenta;
const cuidadora = () => cuentas.get(3) as Cuenta;

const valida = { nombre: 'Ana', apellido: 'Pérez', dni: '30111222' };

beforeEach(() => {
    vi.resetAllMocks();
    silenciarErrores();
    cuentas = crearCuentas();
    instalarSesiones(vi.mocked(Usuario.findByPk) as never, cuentas);
});

describe('POST /api/personas', () => {
    it('401 sin token', async () => {
        const respuesta = await request(app).post('/api/personas').send(valida);

        expect(respuesta.status).toBe(401);
    });

    it('403 si el rol no puede crear personas (cuidadora)', async () => {
        const respuesta = await request(app).post('/api/personas').set('Authorization', bearer(cuidadora())).send(valida);

        expect(respuesta.status).toBe(403);
        expect(Persona.create).not.toHaveBeenCalled();
    });

    it('400 si faltan datos obligatorios (no llega a la base)', async () => {
        const respuesta = await request(app)
            .post('/api/personas')
            .set('Authorization', bearer(admin()))
            .send({ ...valida, nombre: '' });

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.mensaje).toBe('El nombre es obligatorio');
        expect(Persona.findOne).not.toHaveBeenCalled();
    });

    it('201 crea la persona (administrador y secretaria)', async () => {
        vi.mocked(Persona.findOne).mockResolvedValue(null);
        vi.mocked(Persona.create).mockResolvedValue({ id: 50, ...valida } as never);

        for (const cuenta of [admin(), secretaria()]) {
            const respuesta = await request(app).post('/api/personas').set('Authorization', bearer(cuenta)).send(valida);

            expect(respuesta.status).toBe(201);
            expect(respuesta.body).toEqual({ mensaje: 'Persona creada correctamente', persona: { id: 50, ...valida } });
        }
    });

    it('409 si el DNI ya está registrado', async () => {
        vi.mocked(Persona.findOne).mockResolvedValue({ id: 9 } as never);

        const respuesta = await request(app).post('/api/personas').set('Authorization', bearer(admin())).send(valida);

        expect(respuesta.status).toBe(409);
        expect(respuesta.body.mensaje).toBe('El DNI ya está registrado');
    });

    it('409 si la base rechaza el DNI por unicidad (dos altas simultáneas)', async () => {
        vi.mocked(Persona.findOne).mockResolvedValue(null);
        vi.mocked(Persona.create).mockRejectedValue(new UniqueConstraintError({}));

        const respuesta = await request(app).post('/api/personas').set('Authorization', bearer(admin())).send(valida);

        expect(respuesta.status).toBe(409);
    });

    it('500 con mensaje genérico ante un error inesperado (no filtra detalles internos)', async () => {
        vi.mocked(Persona.findOne).mockResolvedValue(null);
        vi.mocked(Persona.create).mockRejectedValue(new Error('password authentication failed for user "postgres"'));

        const respuesta = await request(app).post('/api/personas').set('Authorization', bearer(admin())).send(valida);

        expect(respuesta.status).toBe(500);
        expect(JSON.stringify(respuesta.body)).not.toContain('postgres');
    });
});

describe('PUT /api/personas/:id', () => {
    it('400 si el id no es un entero positivo', async () => {
        const respuesta = await request(app).put('/api/personas/abc').set('Authorization', bearer(admin())).send(valida);

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.mensaje).toBe('El ID de la persona no es válido');
    });

    it('404 si la persona no existe', async () => {
        vi.mocked(Persona.findByPk).mockResolvedValue(null);

        const respuesta = await request(app).put('/api/personas/5').set('Authorization', bearer(admin())).send(valida);

        expect(respuesta.status).toBe(404);
        expect(respuesta.body.mensaje).toBe('Persona no encontrada');
    });

    it('409 si el DNI pertenece a otra persona', async () => {
        vi.mocked(Persona.findByPk).mockResolvedValue(crearRegistroFake({ id: 5, ...valida }) as never);
        vi.mocked(Persona.findOne).mockResolvedValue({ id: 77 } as never);

        const respuesta = await request(app).put('/api/personas/5').set('Authorization', bearer(admin())).send(valida);

        expect(respuesta.status).toBe(409);
    });

    it('200 actualiza la persona', async () => {
        const registro = crearRegistroFake({ id: 5, ...valida });
        vi.mocked(Persona.findByPk).mockResolvedValue(registro as never);
        vi.mocked(Persona.findOne).mockResolvedValue(null);

        const respuesta = await request(app)
            .put('/api/personas/5')
            .set('Authorization', bearer(secretaria()))
            .send({ ...valida, nombre: 'Ana María' });

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.mensaje).toBe('Persona actualizada correctamente');
        expect(registro.update).toHaveBeenCalledWith(expect.objectContaining({ nombre: 'Ana María' }));
    });

    it('403 para la cuidadora', async () => {
        const respuesta = await request(app).put('/api/personas/5').set('Authorization', bearer(cuidadora())).send(valida);

        expect(respuesta.status).toBe(403);
    });
});
