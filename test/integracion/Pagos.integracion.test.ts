import { Op } from 'sequelize';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Familiar, Paciente, Pago, Usuario, VinculoFamiliar } from '../../models';
import pagoRouter from '../../routes/pago.route';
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

const app = crearApp('/api/pagos', pagoRouter);

let cuentas: Map<number, Cuenta>;
const admin = () => cuentas.get(1) as Cuenta;
const secretaria = () => cuentas.get(2) as Cuenta;
const cuidadora = () => cuentas.get(3) as Cuenta;
const familiar = () => cuentas.get(4) as Cuenta;

const valido = { paciente_id: 3, periodo: '2026-11-01', monto: 15000 };
const get = (url: string, cuenta: Cuenta = admin()) => request(app).get(url).set('Authorization', bearer(cuenta));

type Consulta = { where: Record<symbol, Array<Record<string | symbol, unknown>>>; limit: number; offset: number };
const consulta = () => vi.mocked(Pago.findAndCountAll).mock.calls[0][0] as never as Consulta;
const condiciones = () => consulta().where[Op.and];
const enIds = (valor: unknown) => (valor as Record<symbol, unknown>)[Op.in];

beforeEach(() => {
    vi.resetAllMocks();
    silenciarErrores();
    cuentas = crearCuentas();
    instalarSesiones(vi.mocked(Usuario.findByPk) as never, cuentas);
    vi.mocked(Pago.findAndCountAll).mockResolvedValue({ rows: [], count: 0 } as never);
    // el familiar (persona 13) está vinculado al paciente 3
    vi.mocked(Familiar.findOne).mockResolvedValue({ id: 7 } as never);
    vi.mocked(VinculoFamiliar.findAll).mockResolvedValue([{ paciente_id: 3 }] as never);
});

describe('Acceso por rol', () => {
    it('401 sin token y 403 para la cuidadora (no maneja pagos)', async () => {
        expect((await request(app).get('/api/pagos')).status).toBe(401);
        expect((await get('/api/pagos', cuidadora())).status).toBe(403);
        expect((await get('/api/pagos/reporte', cuidadora())).status).toBe(403);
    });

    it('el familiar consulta pero no crea, edita ni borra', async () => {
        vi.mocked(Pago.findAll).mockResolvedValue([] as never);
        const token = bearer(familiar());

        expect((await get('/api/pagos', familiar())).status).toBe(200);
        expect((await request(app).post('/api/pagos').set('Authorization', token).send(valido)).status).toBe(403);
        expect((await request(app).patch('/api/pagos/1').set('Authorization', token).send({ estado: 'pagado' })).status).toBe(403);
        expect((await request(app).delete('/api/pagos/1').set('Authorization', token)).status).toBe(403);
    });
});

describe('GET /api/pagos', () => {
    it('paginado: devuelve { data, total, page, limit, totalPages }', async () => {
        vi.mocked(Pago.findAndCountAll).mockResolvedValue({ rows: [{ id: 1 }], count: 25 } as never);

        const respuesta = await get('/api/pagos?page=2&limit=10');

        expect(respuesta.status).toBe(200);
        expect(respuesta.body).toEqual({ data: [{ id: 1 }], total: 25, page: 2, limit: 10, totalPages: 3 });
    });

    it('manda al backend los filtros por paciente, estado, medio, período y búsqueda', async () => {
        await get(
            '/api/pagos?page=1&paciente_id=3&estado=pagado&medio_pago=qr&periodoDesde=2026-01-01&periodoHasta=2026-06-30&search=perez'
        );

        const lista = condiciones();

        expect(lista).toEqual(
            expect.arrayContaining([{ paciente_id: 3 }, { estado: 'pagado' }, { medio_pago: 'qr' }])
        );
        expect(lista.some((c) => 'periodo' in c)).toBe(true);
        expect(lista.some((c) => Op.or in c)).toBe(true);
    });

    it('un familiar mantiene su alcance aunque pida el paciente de otro por la URL', async () => {
        await get('/api/pagos?page=1&paciente_id=999', familiar());

        const lista = condiciones();

        expect(enIds(lista[0].paciente_id)).toEqual([3]);
        expect(lista).toContainEqual({ paciente_id: 999 });
    });

    it.each([
        ['page=0', 'Los parámetros page y limit deben ser enteros positivos. El límite máximo es 100'],
        ['page=1&order=x', 'El parámetro order debe ser ASC o DESC'],
        ['page=1&paciente_id=abc', 'paciente_id debe ser un entero positivo'],
        ['page=1&estado=perdido', 'El estado del pago no es válido'],
        ['page=1&medio_pago=bitcoin', 'El medio de pago no es válido'],
        ['page=1&periodoDesde=ayer', 'Los períodos deben tener el formato YYYY-MM-DD'],
        ['page=1&periodoDesde=2026-12-01&periodoHasta=2026-01-01', 'periodoDesde no puede ser posterior a periodoHasta']
    ])('400 con %s', async (parametros, mensaje) => {
        const respuesta = await get(`/api/pagos?${parametros}`);

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.mensaje).toBe(mensaje);
        expect(Pago.findAndCountAll).not.toHaveBeenCalled();
    });
});

describe('GET /api/pagos/:id', () => {
    it('un familiar no puede ver el pago de un paciente ajeno (404)', async () => {
        vi.mocked(Pago.findOne).mockResolvedValue(null);

        const respuesta = await get('/api/pagos/9', familiar());

        expect(respuesta.status).toBe(404);
        expect(respuesta.body.mensaje).toBe('Pago no encontrado');

        const { where } = vi.mocked(Pago.findOne).mock.calls[0][0] as never as { where: Record<string, unknown> };

        expect(enIds(where.paciente_id)).toEqual([3]);
    });
});

describe('POST / PUT / PATCH / DELETE', () => {
    it('201 crea el pago pendiente (secretaria)', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValue({ id: 3 } as never);
        vi.mocked(Pago.findOne).mockResolvedValue(null);
        vi.mocked(Pago.create).mockResolvedValue({ id: 8, ...valido } as never);

        const respuesta = await request(app).post('/api/pagos').set('Authorization', bearer(secretaria())).send(valido);

        expect(respuesta.status).toBe(201);
        expect(respuesta.body.mensaje).toBe('Pago creado correctamente');
        expect(vi.mocked(Pago.create).mock.calls[0][0]).toMatchObject({ estado: 'pendiente', fecha_pago: null });
    });

    it('400 con un monto negativo (no llega a la base)', async () => {
        const respuesta = await request(app)
            .post('/api/pagos')
            .set('Authorization', bearer(admin()))
            .send({ ...valido, monto: -1 });

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.mensaje).toBe('El monto debe ser un número mayor o igual a cero');
        expect(Pago.create).not.toHaveBeenCalled();
    });

    it('404 si el paciente no existe y 409 si ya hay un pago de ese período', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 3 } as never);
        vi.mocked(Pago.findOne).mockResolvedValue({ id: 5 } as never);

        const sinPaciente = await request(app).post('/api/pagos').set('Authorization', bearer(admin())).send(valido);
        const duplicado = await request(app).post('/api/pagos').set('Authorization', bearer(admin())).send(valido);

        expect(sinPaciente.status).toBe(404);
        expect(duplicado.status).toBe(409);
        expect(duplicado.body.mensaje).toBe('Ya existe un pago para este paciente y período');
    });

    it('PATCH marca el pago como pagado e ignora campos ajenos', async () => {
        const registro = crearRegistroFake({ id: 1, paciente_id: 3, periodo: '2026-11-01' });
        vi.mocked(Pago.findByPk).mockResolvedValue(registro as never);
        vi.mocked(Pago.findOne).mockResolvedValue(null);

        const respuesta = await request(app)
            .patch('/api/pagos/1')
            .set('Authorization', bearer(secretaria()))
            .send({ estado: 'pagado', id: 99 });

        expect(respuesta.status).toBe(200);
        expect(respuesta.body.mensaje).toBe('Pago actualizado correctamente');
        expect(registro.update).toHaveBeenCalledWith({ estado: 'pagado' });
    });

    it('PATCH 400 con cuerpo vacío', async () => {
        const respuesta = await request(app).patch('/api/pagos/1').set('Authorization', bearer(admin())).send({});

        expect(respuesta.status).toBe(400);
        expect(respuesta.body.mensaje).toBe('Debe enviar al menos un campo para actualizar');
    });

    it('DELETE: la secretaria no puede (403); el administrador sí (200)', async () => {
        const registro = crearRegistroFake({ id: 1 });
        vi.mocked(Pago.findByPk).mockResolvedValue(registro as never);

        const prohibido = await request(app).delete('/api/pagos/1').set('Authorization', bearer(secretaria()));
        const ok = await request(app).delete('/api/pagos/1').set('Authorization', bearer(admin()));

        expect(prohibido.status).toBe(403);
        expect(ok.status).toBe(200);
        expect(ok.body.mensaje).toBe('Pago eliminado correctamente');
    });
});

describe('GET /api/pagos/reporte (exportación)', () => {
    it('exporta en CSV con los filtros aplicados, sin paginar y con el monto numérico', async () => {
        vi.mocked(Pago.findAndCountAll).mockResolvedValue({
            rows: [
                {
                    toJSON: () => ({
                        id: 1,
                        periodo: '2026-11-01',
                        monto: '15000.50',
                        fecha_pago: null,
                        medio_pago: 'qr',
                        estado: 'pagado',
                        observaciones: null,
                        paciente: { persona: { nombre: 'Ana', apellido: 'Pérez', dni: '30111222' } }
                    })
                }
            ],
            count: 1
        } as never);

        const respuesta = await get('/api/pagos/reporte?formato=csv&estado=pagado');

        expect(respuesta.status).toBe(200);
        expect(respuesta.headers['content-disposition']).toBe('attachment; filename="pagos.csv"');
        expect(respuesta.text).toContain('Pérez, Ana');
        expect(respuesta.text).toContain('15000.5');
        expect(consulta()).toMatchObject({ limit: 10000, offset: 0 });
        expect(condiciones()).toContainEqual({ estado: 'pagado' });
    });

    it('el familiar solo exporta pagos de sus pacientes', async () => {
        await get('/api/pagos/reporte?formato=csv', familiar());

        expect(enIds(condiciones()[0].paciente_id)).toEqual([3]);
    });

    it('400 con un estado o formato inválidos', async () => {
        expect((await get('/api/pagos/reporte?estado=perdido')).status).toBe(400);
        expect((await get('/api/pagos/reporte?formato=docx')).status).toBe(400);
    });
});
