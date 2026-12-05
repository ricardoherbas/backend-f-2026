import { Op } from 'sequelize';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Cuidadora, Turno, Usuario } from '../../models';
import turnoRouter from '../../routes/turno.route';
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

const app = crearApp('/api/turnos', turnoRouter);

let cuentas: Map<number, Cuenta>;
const admin = () => cuentas.get(1) as Cuenta;
const secretaria = () => cuentas.get(2) as Cuenta;
const cuidadora = () => cuentas.get(3) as Cuenta;
const familiar = () => cuentas.get(4) as Cuenta;

const valido = { dia_semana: 'lunes', hora_inicio: '08:00', hora_fin: '16:00' };
const turno = (id: number, cambios: object = {}) => ({
    id,
    dia_semana: 'lunes',
    hora_inicio: '08:00:00',
    hora_fin: '16:00:00',
    activo: true,
    ...cambios
});
const get = (url: string, cuenta: Cuenta = admin()) => request(app).get(url).set('Authorization', bearer(cuenta));

beforeEach(() => {
    vi.resetAllMocks();
    silenciarErrores();
    cuentas = crearCuentas();
    instalarSesiones(vi.mocked(Usuario.findByPk) as never, cuentas);
    vi.mocked(Turno.findAndCountAll).mockResolvedValue({ rows: [], count: 0 } as never);
    vi.mocked(Cuidadora.findOne).mockResolvedValue({ id: 40 } as never);
});

describe('Acceso por rol', () => {
    it('401 sin token y 403 para el familiar', async () => {
        expect((await request(app).get('/api/turnos')).status).toBe(401);
        expect((await get('/api/turnos', familiar())).status).toBe(403);
    });

    it('la cuidadora consulta pero no crea ni borra', async () => {
        vi.mocked(Turno.findAll).mockResolvedValue([] as never);

        expect((await get('/api/turnos', cuidadora())).status).toBe(200);
        expect((await request(app).post('/api/turnos').set('Authorization', bearer(cuidadora())).send(valido)).status).toBe(403);
        expect((await request(app).delete('/api/turnos/1').set('Authorization', bearer(cuidadora()))).status).toBe(403);
    });
});

describe('GET /api/turnos', () => {
    it('sin paginación devuelve el listado completo', async () => {
        vi.mocked(Turno.findAll).mockResolvedValue([turno(1)] as never);

        const respuesta = await get('/api/turnos');

        expect(respuesta.status).toBe(200);
        expect(respuesta.body).toEqual([turno(1)]);
    });

    it('paginado: devuelve { data, total, page, limit, totalPages }', async () => {
        vi.mocked(Turno.findAndCountAll).mockResolvedValue({ rows: [turno(1)], count: 25 } as never);

        const respuesta = await get('/api/turnos?page=2&limit=10');

        expect(respuesta.status).toBe(200);
        expect(respuesta.body).toEqual({ data: [turno(1)], total: 25, page: 2, limit: 10, totalPages: 3 });
    });

    it('manda al backend los filtros por día, estado y búsqueda', async () => {
        await get('/api/turnos?page=1&dia_semana=martes&activo=false&search=08');

        const { where } = vi.mocked(Turno.findAndCountAll).mock.calls[0][0] as never as {
            where: Record<symbol | string, unknown>;
        };

        expect(where.dia_semana).toBe('martes');
        expect(where.activo).toBe(false);
        expect(where[Op.or]).toHaveLength(3);
    });

    it('una cuidadora solo recibe los turnos de sus asignaciones activas', async () => {
        await get('/api/turnos?page=1', cuidadora());

        const { include } = vi.mocked(Turno.findAndCountAll).mock.calls[0][0] as never as {
            include: Array<{ required: boolean; where: object }>;
        };

        expect(include[0]).toMatchObject({ required: true, where: { cuidador_id: 40, activo: true } });
    });

    it.each([
        ['page=0', 'Los parámetros page y limit deben ser enteros positivos. El límite máximo es 100'],
        ['limit=500', 'Los parámetros page y limit deben ser enteros positivos. El límite máximo es 100'],
        ['page=1&order=x', 'El parámetro order debe ser ASC o DESC'],
        ['page=1&activo=quizas', 'El parámetro activo debe ser true o false']
    ])('400 con %s', async (consulta, mensaje) => {
        const respuesta = await get(`/api/turnos?${consulta}`);

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.mensaje).toBe(mensaje);
    });
});

describe('POST / PUT / PATCH / DELETE', () => {
    it('201 crea el turno (activo por defecto)', async () => {
        vi.mocked(Turno.create).mockResolvedValue(turno(9) as never);

        const respuesta = await request(app).post('/api/turnos').set('Authorization', bearer(secretaria())).send(valido);

        expect(respuesta.status).toBe(201);
        expect(respuesta.body.mensaje).toBe('Turno creado correctamente');
        expect(Turno.create).toHaveBeenCalledWith({ ...valido, activo: true });
    });

    it('400 si la hora de fin no es posterior a la de inicio', async () => {
        const respuesta = await request(app)
            .post('/api/turnos')
            .set('Authorization', bearer(admin()))
            .send({ ...valido, hora_fin: '07:00' });

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.mensaje).toBe('La hora de fin debe ser posterior a la hora de inicio');
        expect(Turno.create).not.toHaveBeenCalled();
    });

    it('PATCH cambia un solo campo e ignora los que no son editables', async () => {
        const registro = crearRegistroFake(turno(1));
        vi.mocked(Turno.findByPk).mockResolvedValue(registro as never);

        const respuesta = await request(app)
            .patch('/api/turnos/1')
            .set('Authorization', bearer(admin()))
            .send({ activo: false, id: 99 });

        expect(respuesta.status).toBe(200);
        expect(registro.update).toHaveBeenCalledWith({ activo: false });
    });

    it('PATCH con una hora que contradice la guardada responde 400 desde el servicio', async () => {
        vi.mocked(Turno.findByPk).mockResolvedValue(crearRegistroFake(turno(1)) as never);

        const respuesta = await request(app)
            .patch('/api/turnos/1')
            .set('Authorization', bearer(admin()))
            .send({ hora_inicio: '17:00' });

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.mensaje).toBe('La hora de fin debe ser posterior a la hora de inicio');
    });

    it('PATCH con cuerpo vacío responde 400', async () => {
        const respuesta = await request(app).patch('/api/turnos/1').set('Authorization', bearer(admin())).send({});

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.mensaje).toBe('Debe enviar al menos un campo para actualizar');
    });

    it('PUT 404 si el turno no existe', async () => {
        vi.mocked(Turno.findByPk).mockResolvedValue(null);

        const respuesta = await request(app).put('/api/turnos/9').set('Authorization', bearer(admin())).send(valido);

        expect(respuesta.status).toBe(404);
        expect(respuesta.body.mensaje).toBe('Turno no encontrado');
    });

    it('DELETE: la secretaria no puede (403); el administrador sí (200)', async () => {
        const registro = crearRegistroFake(turno(1));
        vi.mocked(Turno.findByPk).mockResolvedValue(registro as never);

        const prohibido = await request(app).delete('/api/turnos/1').set('Authorization', bearer(secretaria()));
        const ok = await request(app).delete('/api/turnos/1').set('Authorization', bearer(admin()));

        expect(prohibido.status).toBe(403);
        expect(ok.status).toBe(200);
        expect(ok.body.mensaje).toBe('Turno eliminado correctamente');
    });
});

describe('GET /api/turnos/reporte', () => {
    it('exporta en CSV con los filtros aplicados y el estado en Sí/No', async () => {
        vi.mocked(Turno.findAndCountAll).mockResolvedValue({
            rows: [turno(1), turno(2, { activo: false })],
            count: 2
        } as never);

        const respuesta = await get('/api/turnos/reporte?formato=csv&dia_semana=lunes');

        expect(respuesta.status).toBe(200);
        expect(respuesta.headers['content-disposition']).toBe('attachment; filename="turnos.csv"');
        expect(respuesta.text).toContain('Sí');
        expect(respuesta.text).toContain('No');

        const { where, limit } = vi.mocked(Turno.findAndCountAll).mock.calls[0][0] as never as {
            where: Record<string, unknown>;
            limit: number;
        };

        expect(where.dia_semana).toBe('lunes');
        expect(limit).toBe(10000);
    });

    it('400 con un activo inválido y con un formato desconocido', async () => {
        expect((await get('/api/turnos/reporte?activo=quizas')).status).toBe(400);
        expect((await get('/api/turnos/reporte?formato=docx')).status).toBe(400);
    });
});
