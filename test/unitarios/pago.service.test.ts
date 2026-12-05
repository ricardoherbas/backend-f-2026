import { Op } from 'sequelize';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Paciente, Pago } from '../../models';
import {
    actualizarPago,
    crearPago,
    eliminarPago,
    generarReportePagos,
    listarPagos,
    listarPagosPaginado,
    obtenerPago
} from '../../services/pago.service';
import { obtenerPacientesVinculados } from '../../services/vinculoFamiliar.service';
import { AppError } from '../../utils/app-error';
import { capturarError, crearRegistroFake } from '../helpers/modelos.mock';

vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});
vi.mock('../../services/vinculoFamiliar.service', () => ({ obtenerPacientesVinculados: vi.fn() }));

type Opciones = {
    where: Record<symbol | string, unknown>;
    include: unknown[];
    order: unknown;
    limit: number;
    offset: number;
    distinct: boolean;
};

const opciones = () => vi.mocked(Pago.findAndCountAll).mock.calls[0][0] as unknown as Opciones;

/** Condiciones que el service unió con AND. */
const condiciones = () => opciones().where[Op.and] as Array<Record<string | symbol, unknown>>;
const enIds = (valor: unknown) => (valor as Record<symbol, unknown>)[Op.in];

const datos = { paciente_id: 1, periodo: new Date('2026-11-01T00:00:00.000Z'), monto: 15000 };

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(Pago.findAndCountAll).mockResolvedValue({ rows: [], count: 0 } as never);
    vi.mocked(obtenerPacientesVinculados).mockResolvedValue([1, 2]);
});

describe('crearPago', () => {
    it('lanza 404 si el paciente no existe', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValue(null);

        const error = await capturarError(crearPago(datos));

        expect((error as AppError).statusCode).toBe(404);
        expect((error as AppError).message).toBe('El paciente no existe');
    });

    it('lanza 409 si ya hay un pago para ese paciente y período', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValue({ id: 1 } as never);
        vi.mocked(Pago.findOne).mockResolvedValue({ id: 5 } as never);

        const error = await capturarError(crearPago(datos));

        expect((error as AppError).statusCode).toBe(409);
        expect((error as AppError).message).toBe('Ya existe un pago para este paciente y período');
        expect(Pago.findOne).toHaveBeenCalledWith({ where: { paciente_id: 1, periodo: datos.periodo } });
        expect(Pago.create).not.toHaveBeenCalled();
    });

    it('crea el pago pendiente y con null en los opcionales ausentes', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValue({ id: 1 } as never);
        vi.mocked(Pago.findOne).mockResolvedValue(null);

        await crearPago(datos);

        expect(Pago.create).toHaveBeenCalledWith({
            ...datos,
            fecha_pago: null,
            medio_pago: null,
            observaciones: null,
            estado: 'pendiente'
        });
    });

    it('conserva estado, medio y fecha de pago enviados', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValue({ id: 1 } as never);
        vi.mocked(Pago.findOne).mockResolvedValue(null);

        await crearPago({ ...datos, estado: 'pagado', medio_pago: 'transferencia', fecha_pago: new Date('2026-11-05T00:00:00.000Z'), observaciones: 'ok' });

        expect(Pago.create).toHaveBeenCalledWith({
            ...datos,
            estado: 'pagado',
            medio_pago: 'transferencia',
            fecha_pago: new Date('2026-11-05T00:00:00.000Z'),
            observaciones: 'ok'
        });
    });
});

describe('obtenerPago y listarPagos (alcance del familiar)', () => {
    it('busca por id incluyendo al paciente con su persona', async () => {
        const encontrado = { id: 5 };
        vi.mocked(Pago.findOne).mockResolvedValue(encontrado as never);

        await expect(obtenerPago(5)).resolves.toBe(encontrado);
        expect(vi.mocked(Pago.findOne).mock.calls[0][0]).toMatchObject({ where: { id: 5 } });
        expect(obtenerPacientesVinculados).not.toHaveBeenCalled();
    });

    it('lanza 404 si no existe', async () => {
        vi.mocked(Pago.findOne).mockResolvedValue(null);

        const error = await capturarError(obtenerPago(5));

        expect((error as AppError).message).toBe('Pago no encontrado');
    });

    it('un familiar solo ve pagos de sus pacientes vinculados', async () => {
        vi.mocked(Pago.findOne).mockResolvedValue({ id: 5 } as never);

        await obtenerPago(5, 500);

        const { where } = vi.mocked(Pago.findOne).mock.calls[0][0] as unknown as Opciones;

        expect(enIds(where.paciente_id)).toEqual([1, 2]);
        expect(where.id).toBe(5);
    });

    it('listar ordena por período descendente', async () => {
        await listarPagos();

        expect(vi.mocked(Pago.findAll).mock.calls[0][0]).toMatchObject({
            where: {},
            order: [['periodo', 'DESC'], ['id', 'ASC']]
        });
    });

    it('listar limita al familiar', async () => {
        await listarPagos(500);

        const { where } = vi.mocked(Pago.findAll).mock.calls[0][0] as unknown as Opciones;

        expect(enIds(where.paciente_id)).toEqual([1, 2]);
    });
});

describe('listarPagosPaginado', () => {
    it('devuelve { data, total, page, limit, totalPages } y calcula el offset', async () => {
        vi.mocked(Pago.findAndCountAll).mockResolvedValue({ rows: [{ id: 1 }], count: 25 } as never);

        const resultado = await listarPagosPaginado({ page: 2, limit: 10 });

        expect(opciones()).toMatchObject({ limit: 10, offset: 10, distinct: true });
        expect(resultado).toEqual({ data: [{ id: 1 }], total: 25, page: 2, limit: 10, totalPages: 3 });
    });

    it('por defecto ordena por período descendente', async () => {
        await listarPagosPaginado({ page: 1, limit: 10 });

        expect(opciones().order).toEqual([['periodo', 'DESC'], ['id', 'ASC']]);
    });

    it('sin filtros solo hay una condición vacía', async () => {
        await listarPagosPaginado({ page: 1, limit: 10 });

        expect(condiciones()).toEqual([{}]);
    });

    it('aplica los filtros por paciente, estado y medio de pago', async () => {
        await listarPagosPaginado({ page: 1, limit: 10, paciente_id: 1, estado: 'pagado', medio_pago: 'qr' });

        expect(condiciones()).toEqual(
            expect.arrayContaining([{ paciente_id: 1 }, { estado: 'pagado' }, { medio_pago: 'qr' }])
        );
    });

    it('arma el rango de períodos con desde y/o hasta', async () => {
        await listarPagosPaginado({ page: 1, limit: 10, periodoDesde: '2026-01-01', periodoHasta: '2026-06-01' });
        const rango = condiciones().find((c) => 'periodo' in c)?.periodo as Record<symbol, string>;

        expect(rango[Op.gte]).toBe('2026-01-01');
        expect(rango[Op.lte]).toBe('2026-06-01');
    });

    it('la búsqueda mira observaciones y datos de la persona del paciente', async () => {
        await listarPagosPaginado({ page: 1, limit: 10, search: 'perez' });

        const busqueda = condiciones().find((c) => Op.or in c)?.[Op.or] as Array<Record<string, unknown>>;

        expect(busqueda.map((c) => Object.keys(c)[0])).toEqual([
            'observaciones',
            '$paciente.persona.nombre$',
            '$paciente.persona.apellido$',
            '$paciente.persona.dni$'
        ]);
    });

    it('un familiar conserva su alcance aunque pida otro paciente por la URL (se combinan con AND)', async () => {
        await listarPagosPaginado({ page: 1, limit: 10, paciente_id: 999 }, 500);

        const lista = condiciones();

        expect(enIds((lista[0] as Record<string, unknown>).paciente_id)).toEqual([1, 2]);
        expect(lista).toContainEqual({ paciente_id: 999 });
    });

    it('ordena por un campo permitido ASC; uno inválido cae en período', async () => {
        await listarPagosPaginado({ page: 1, limit: 10, sortBy: 'monto', order: 'ASC' });
        expect(opciones().order).toEqual([['monto', 'ASC'], ['id', 'ASC']]);

        vi.mocked(Pago.findAndCountAll).mockClear();
        await listarPagosPaginado({ page: 1, limit: 10, sortBy: 'x; drop' });
        expect(opciones().order).toEqual([['periodo', 'DESC'], ['id', 'ASC']]);
    });
});

describe('actualizarPago', () => {
    const existente = () => crearRegistroFake({ id: 5, paciente_id: 1, periodo: new Date('2026-11-01T00:00:00.000Z') });

    it('lanza 404 si no existe', async () => {
        vi.mocked(Pago.findByPk).mockResolvedValue(null);

        const error = await capturarError(actualizarPago(5, { estado: 'pagado' }));

        expect((error as AppError).statusCode).toBe(404);
    });

    it('lanza 404 si el paciente nuevo no existe', async () => {
        vi.mocked(Pago.findByPk).mockResolvedValue(existente() as never);
        vi.mocked(Paciente.findByPk).mockResolvedValue(null);

        const error = await capturarError(actualizarPago(5, { paciente_id: 9 }));

        expect((error as AppError).message).toBe('El paciente no existe');
    });

    it('rechaza con 409 si el paciente y período ya tienen OTRO pago', async () => {
        const registro = existente();
        vi.mocked(Pago.findByPk).mockResolvedValue(registro as never);
        vi.mocked(Pago.findOne).mockResolvedValue({ id: 77 } as never);

        const error = await capturarError(actualizarPago(5, { periodo: new Date('2026-12-01T00:00:00.000Z') }));

        expect((error as AppError).statusCode).toBe(409);
        expect(registro.update).not.toHaveBeenCalled();

        const { where } = vi.mocked(Pago.findOne).mock.calls[0][0] as unknown as {
            where: { paciente_id: number; periodo: Date; id: Record<symbol, number> };
        };

        expect(where.paciente_id).toBe(1);
        expect(where.periodo).toEqual(new Date('2026-12-01T00:00:00.000Z'));
        expect(where.id[Op.ne]).toBe(5);
    });

    it('si no cambia paciente ni período, compara con los guardados y actualiza', async () => {
        const registro = existente();
        vi.mocked(Pago.findByPk).mockResolvedValue(registro as never);
        vi.mocked(Pago.findOne).mockResolvedValue(null);

        const resultado = await actualizarPago(5, { estado: 'pagado' });

        expect(Paciente.findByPk).not.toHaveBeenCalled();
        expect(vi.mocked(Pago.findOne).mock.calls[0][0]).toMatchObject({
            where: { paciente_id: 1, periodo: new Date('2026-11-01T00:00:00.000Z') }
        });
        expect(registro.update).toHaveBeenCalledWith({ estado: 'pagado' });
        expect(resultado).toBe(registro);
    });
});

describe('eliminarPago', () => {
    it('elimina el pago', async () => {
        const registro = crearRegistroFake({ id: 5 });
        vi.mocked(Pago.findByPk).mockResolvedValue(registro as never);

        await eliminarPago(5);

        expect(registro.destroy).toHaveBeenCalledTimes(1);
    });

    it('lanza 404 si no existe', async () => {
        vi.mocked(Pago.findByPk).mockResolvedValue(null);

        const error = await capturarError(eliminarPago(5));

        expect((error as AppError).statusCode).toBe(404);
    });
});

describe('generarReportePagos', () => {
    it('trae todos los registros filtrados, respeta el alcance del familiar y convierte el monto a número', async () => {
        const conJson = (json: object) => ({ toJSON: () => json });
        vi.mocked(Pago.findAndCountAll).mockResolvedValue({
            rows: [
                conJson({
                    id: 1,
                    periodo: '2026-11-01',
                    monto: '15000.50',
                    fecha_pago: '2026-11-05',
                    medio_pago: 'qr',
                    estado: 'pagado',
                    observaciones: 'ok',
                    paciente: { persona: { nombre: 'Ana', apellido: 'Pérez', dni: '30111222' } }
                }),
                conJson({ id: 2, periodo: '2026-12-01', monto: 0, fecha_pago: null, medio_pago: null, estado: 'pendiente', observaciones: null })
            ],
            count: 2
        } as never);

        const reporte = await generarReportePagos({ estado: 'pagado' }, 500);

        expect(opciones()).toMatchObject({ limit: 10000, offset: 0 });
        expect(enIds((condiciones()[0] as Record<string, unknown>).paciente_id)).toEqual([1, 2]);
        expect(reporte.titulo).toBe('Pagos');
        expect(reporte.filas).toEqual([
            {
                id: 1,
                paciente: 'Pérez, Ana',
                dni: '30111222',
                periodo: '2026-11-01',
                monto: 15000.5,
                fecha_pago: '2026-11-05',
                medio_pago: 'qr',
                estado: 'pagado',
                observaciones: 'ok'
            },
            {
                id: 2,
                paciente: '',
                dni: '',
                periodo: '2026-12-01',
                monto: 0,
                fecha_pago: '',
                medio_pago: '',
                estado: 'pendiente',
                observaciones: ''
            }
        ]);
    });
});
