import { Op } from 'sequelize';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Asignacion, Cuidadora, Familiar, Paciente, Persona, Usuario, VinculoFamiliar } from '../../models';
import pacienteRouter from '../../routes/paciente.route';
import { bearer, crearApp, crearCuentas, instalarSesiones, silenciarErrores, type Cuenta } from '../helpers/appIntegracion';
import { crearRegistroFake } from '../helpers/modelos.mock';

vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});
vi.mock('../../config/conexion-bd', async () => {
    const { crearConexionBdMock } = await import('../helpers/modelos.mock');
    return crearConexionBdMock();
});

const app = crearApp('/api/pacientes', pacienteRouter);

let cuentas: Map<number, Cuenta>;
const admin = () => cuentas.get(1) as Cuenta;
const secretaria = () => cuentas.get(2) as Cuenta;
const cuidadora = () => cuentas.get(3) as Cuenta;
const familiar = () => cuentas.get(4) as Cuenta;

const get = (url: string, cuenta: Cuenta = admin()) => request(app).get(url).set('Authorization', bearer(cuenta));

type Consulta = {
    where: Record<symbol | string, unknown>;
    include: Array<{ required: boolean; where: Record<symbol, unknown> | undefined }>;
    order: Array<Array<unknown>>;
    offset: number;
    limit: number;
};
const consulta = () => vi.mocked(Paciente.findAndCountAll).mock.calls[0][0] as never as Consulta;
const enIds = (valor: unknown) => (valor as Record<symbol, unknown>)[Op.in];

beforeEach(() => {
    vi.resetAllMocks();
    silenciarErrores();
    cuentas = crearCuentas();
    instalarSesiones(vi.mocked(Usuario.findByPk) as never, cuentas);
    vi.mocked(Paciente.findAndCountAll).mockResolvedValue({ rows: [], count: 0 } as never);
    // familiar (persona 13) vinculado al paciente 3; cuidadora (persona 12) asignada al paciente 5
    vi.mocked(Familiar.findOne).mockResolvedValue({ id: 7 } as never);
    vi.mocked(VinculoFamiliar.findAll).mockResolvedValue([{ paciente_id: 3 }] as never);
    vi.mocked(Cuidadora.findOne).mockResolvedValue({ id: 40 } as never);
    vi.mocked(Asignacion.findAll).mockResolvedValue([{ paciente_id: 5 }] as never);
});

describe('GET /api/pacientes (búsqueda, filtros y paginación en el backend)', () => {
    it('401 sin token', async () => {
        expect((await request(app).get('/api/pacientes')).status).toBe(401);
    });

    it('sin paginación devuelve el listado completo', async () => {
        vi.mocked(Paciente.findAll).mockResolvedValue([{ id: 1 }] as never);

        const respuesta = await get('/api/pacientes');

        expect(respuesta.status).toBe(200);
        expect(respuesta.body).toEqual([{ id: 1 }]);
    });

    it('paginado: devuelve { datos, paginacion }', async () => {
        vi.mocked(Paciente.findAndCountAll).mockResolvedValue({ rows: [{ id: 6 }], count: 12 } as never);

        const respuesta = await get('/api/pacientes?page=2&limit=5');

        expect(respuesta.status).toBe(200);
        expect(respuesta.body).toEqual({
            datos: [{ id: 6 }],
            paginacion: { pagina: 2, limite: 5, total: 12, totalPaginas: 3 }
        });
        expect(consulta()).toMatchObject({ limit: 5, offset: 5 });
    });

    it('traduce búsqueda, obra social, estado y orden a la consulta SQL', async () => {
        await get('/api/pacientes?page=1&search=ana&obra_social=osde&activo=true&sortBy=apellido&order=desc');

        const { where, include, order } = consulta();

        expect(where.activo).toBe(true);
        expect(where.obra_social).toEqual({ [Op.iLike]: '%osde%' });
        expect(include[0].required).toBe(true);
        expect(include[0].where?.[Op.or]).toHaveLength(3);
        expect((order[0][0] as { as: string }).as).toBe('persona');
        expect(order[0].slice(1)).toEqual(['apellido', 'DESC']);
    });

    it.each([
        ['page=0', 'Los parámetros page y limit deben ser enteros positivos'],
        ['limit=101', 'El límite máximo de registros por página es 100'],
        ['page=1&activo=quizas', 'El parámetro activo debe ser true o false'],
        ['page=1&order=otro', 'El parámetro order debe ser ASC o DESC']
    ])('400 con %s', async (parametros, mensaje) => {
        const respuesta = await get(`/api/pacientes?${parametros}`);

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.mensaje).toBe(mensaje);
        expect(Paciente.findAndCountAll).not.toHaveBeenCalled();
    });

    it('un familiar solo recibe los pacientes a los que está vinculado', async () => {
        await get('/api/pacientes?page=1', familiar());

        expect(enIds(consulta().where.id)).toEqual([3]);
    });

    it('una cuidadora solo recibe los pacientes que tiene asignados', async () => {
        await get('/api/pacientes?page=1', cuidadora());

        expect(enIds(consulta().where.id)).toEqual([5]);
    });
});

describe('GET /api/pacientes/:id', () => {
    it('un familiar no puede ver un paciente ajeno (404, no revela que existe)', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValue({ id: 9 } as never);

        const respuesta = await get('/api/pacientes/9', familiar());

        expect(respuesta.status).toBe(404);
        expect(respuesta.body.mensaje).toBe('Paciente no encontrado');
    });

    it('un familiar sí ve a su paciente vinculado', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValue({ id: 3, direccion: 'Calle 1' } as never);

        const respuesta = await get('/api/pacientes/3', familiar());

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.id).toBe(3);
    });

    it('una cuidadora no ve pacientes que no tiene asignados', async () => {
        const respuesta = await get('/api/pacientes/3', cuidadora());

        expect(respuesta.status).toBe(404);
    });

    it('404 si no existe', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValue(null);

        expect((await get('/api/pacientes/99')).status).toBe(404);
    });
});

describe('POST / PUT / DELETE', () => {
    it('201 crea el paciente (secretaria)', async () => {
        vi.mocked(Persona.findByPk).mockResolvedValue({ id: 101 } as never);
        vi.mocked(Paciente.findOne).mockResolvedValue(null);
        vi.mocked(Paciente.create).mockResolvedValue({ id: 5, persona_id: 101 } as never);

        const respuesta = await request(app)
            .post('/api/pacientes')
            .set('Authorization', bearer(secretaria()))
            .send({ persona_id: 101, direccion: 'Calle 1', obra_social: 'OSDE' });

        expect(respuesta.status).toBe(201);
        expect(respuesta.body.mensaje).toBe('Paciente creado correctamente');
        expect(Paciente.create).toHaveBeenCalledWith({
            persona_id: 101,
            direccion: 'Calle 1',
            obra_social: 'OSDE',
            observaciones: null,
            activo: true
        });
    });

    it.each([
        ['400 si persona_id es inválido', { persona_id: 0 }, 400, 'persona_id debe ser un número entero válido'],
        ['404 si la persona no existe', { persona_id: 5 }, 404, 'La persona no existe']
    ])('%s', async (_caso, cuerpo, estado, mensaje) => {
        vi.mocked(Persona.findByPk).mockResolvedValue(null);

        const respuesta = await request(app).post('/api/pacientes').set('Authorization', bearer(admin())).send(cuerpo);

        expect(respuesta.status).toBe(estado);
        expect(respuesta.body.mensaje).toBe(mensaje);
    });

    it('409 si la persona ya es paciente', async () => {
        vi.mocked(Persona.findByPk).mockResolvedValue({ id: 5 } as never);
        vi.mocked(Paciente.findOne).mockResolvedValue({ id: 1 } as never);

        const respuesta = await request(app).post('/api/pacientes').set('Authorization', bearer(admin())).send({ persona_id: 5 });

        expect(respuesta.status).toBe(409);
        expect(respuesta.body.mensaje).toBe('La persona ya es paciente');
    });

    it('403 para cuidadora y familiar en altas, ediciones y bajas', async () => {
        for (const cuenta of [cuidadora(), familiar()]) {
            const token = bearer(cuenta);

            expect((await request(app).post('/api/pacientes').set('Authorization', token).send({ persona_id: 1 })).status).toBe(403);
            expect((await request(app).put('/api/pacientes/1').set('Authorization', token).send({ direccion: 'x' })).status).toBe(403);
            expect((await request(app).delete('/api/pacientes/1').set('Authorization', token)).status).toBe(403);
        }
    });

    it('PUT 200 actualiza los campos enviados', async () => {
        const registro = crearRegistroFake({ id: 1 });
        vi.mocked(Paciente.findByPk).mockResolvedValue(registro as never);

        const respuesta = await request(app)
            .put('/api/pacientes/1')
            .set('Authorization', bearer(secretaria()))
            .send({ direccion: 'Calle 2', activo: false });

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.mensaje).toBe('Paciente actualizado correctamente');
        expect(registro.update).toHaveBeenCalledWith(expect.objectContaining({ direccion: 'Calle 2', activo: false }));
    });

    it('PUT 400 con un campo inválido y 404 si no existe', async () => {
        const invalido = await request(app).put('/api/pacientes/1').set('Authorization', bearer(admin())).send({ activo: 'si' });

        vi.mocked(Paciente.findByPk).mockResolvedValue(null);
        const noExiste = await request(app).put('/api/pacientes/9').set('Authorization', bearer(admin())).send({ direccion: 'x' });

        expect(invalido.status).toBe(400);
        expect(invalido.body.mensaje).toBe('activo debe ser booleano');
        expect(noExiste.status).toBe(404);
    });

    it('DELETE: la secretaria no puede (403); el administrador sí (200)', async () => {
        const registro = crearRegistroFake({ id: 1 });
        vi.mocked(Paciente.findByPk).mockResolvedValue(registro as never);

        const prohibido = await request(app).delete('/api/pacientes/1').set('Authorization', bearer(secretaria()));
        const ok = await request(app).delete('/api/pacientes/1').set('Authorization', bearer(admin()));

        expect(prohibido.status).toBe(403);
        expect(ok.status).toBe(200);
        expect(ok.body.mensaje).toBe('Paciente eliminado correctamente');
        expect(registro.destroy).toHaveBeenCalledTimes(1);
    });
});

describe('GET /api/pacientes/reporte (exportación)', () => {
    const fila = (id: number, apellido: string) => ({
        toJSON: () => ({
            id,
            direccion: 'Calle 1',
            obra_social: 'OSDE',
            activo: true,
            persona: { nombre: 'Ana', apellido, dni: '30111222' }
        })
    });

    it('exporta en CSV con los filtros aplicados y sin paginar', async () => {
        vi.mocked(Paciente.findAndCountAll).mockResolvedValue({ rows: [fila(1, 'Pérez')], count: 1 } as never);

        const respuesta = await get('/api/pacientes/reporte?formato=csv&search=perez&activo=true');

        expect(respuesta.status).toBe(200);
        expect(respuesta.headers['content-disposition']).toBe('attachment; filename="pacientes.csv"');
        expect(respuesta.text).toContain('Pérez');
        expect(consulta()).toMatchObject({ limit: 10000, offset: 0 });
        expect(consulta().where.activo).toBe(true);
    });

    it('el familiar solo exporta sus pacientes vinculados', async () => {
        await get('/api/pacientes/reporte?formato=csv', familiar());

        expect(enIds(consulta().where.id)).toEqual([3]);
    });

    it('400 con un formato desconocido', async () => {
        expect((await get('/api/pacientes/reporte?formato=docx')).status).toBe(400);
    });
});
