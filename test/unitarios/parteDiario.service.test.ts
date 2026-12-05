import { Op } from 'sequelize';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Asignacion, ParteDiario } from '../../models';
import { obtenerCuidadoraPorPersona } from '../../services/asignacion.service';
import {
    actualizarParteDiario,
    crearParteDiario,
    eliminarParteDiario,
    generarReportePartesDiarios,
    listarPartesDiarios,
    listarPartesDiariosPaginado,
    obtenerParteDiario
} from '../../services/parteDiario.service';
import { obtenerPacientesVinculados } from '../../services/vinculoFamiliar.service';
import { AppError } from '../../utils/app-error';
import { capturarError, crearRegistroFake } from '../helpers/modelos.mock';

vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});
vi.mock('../../services/vinculoFamiliar.service', () => ({ obtenerPacientesVinculados: vi.fn() }));
vi.mock('../../services/asignacion.service', () => ({ obtenerCuidadoraPorPersona: vi.fn() }));

type Asoc = { as: string; required?: boolean; where?: Record<string, unknown> };
type Opciones = {
    where: Record<symbol | string, unknown>;
    include: Asoc[];
    order: unknown;
    limit: number;
    offset: number;
    distinct: boolean;
};

const opciones = () => vi.mocked(ParteDiario.findAndCountAll).mock.calls[0][0] as unknown as Opciones;
const enIds = (valor: unknown) => (valor as Record<symbol, unknown>)[Op.in];

const datos = { asignacion_id: 4, fecha: new Date('2026-11-30T00:00:00.000Z') };

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(ParteDiario.findAndCountAll).mockResolvedValue({ rows: [], count: 0 } as never);
    vi.mocked(obtenerPacientesVinculados).mockResolvedValue([1, 2]);
    vi.mocked(obtenerCuidadoraPorPersona).mockResolvedValue({ id: 40 } as never);
});

describe('crearParteDiario', () => {
    it('crea el parte con null en los campos opcionales ausentes', async () => {
        vi.mocked(Asignacion.findOne).mockResolvedValue({ id: 4 } as never);

        await crearParteDiario(datos);

        expect(Asignacion.findOne).toHaveBeenCalledWith({ where: { id: 4 } });
        expect(ParteDiario.create).toHaveBeenCalledWith({
            ...datos,
            animo: null,
            alimentacion: null,
            descanso: null,
            higiene: null,
            novedades: null,
            observaciones: null
        });
    });

    it('conserva los campos enviados', async () => {
        vi.mocked(Asignacion.findOne).mockResolvedValue({ id: 4 } as never);

        await crearParteDiario({ ...datos, animo: 'bueno', novedades: 'Sin novedades' });

        expect(vi.mocked(ParteDiario.create).mock.calls[0][0]).toMatchObject({
            animo: 'bueno',
            novedades: 'Sin novedades'
        });
    });

    it('lanza 404 si la asignación no existe', async () => {
        vi.mocked(Asignacion.findOne).mockResolvedValue(null);

        const error = await capturarError(crearParteDiario(datos));

        expect((error as AppError).statusCode).toBe(404);
        expect(ParteDiario.create).not.toHaveBeenCalled();
    });

    it('una cuidadora solo puede cargar partes de SUS asignaciones', async () => {
        vi.mocked(Asignacion.findOne).mockResolvedValue({ id: 4 } as never);

        await crearParteDiario(datos, 99);

        expect(obtenerCuidadoraPorPersona).toHaveBeenCalledWith(99);
        expect(Asignacion.findOne).toHaveBeenCalledWith({ where: { id: 4, cuidador_id: 40 } });
    });

    it('si la asignación es de otra cuidadora responde 404 y no crea el parte', async () => {
        vi.mocked(Asignacion.findOne).mockResolvedValue(null);

        const error = await capturarError(crearParteDiario(datos, 99));

        expect((error as AppError).message).toBe('La asignación no existe o no pertenece a la cuidadora');
        expect(ParteDiario.create).not.toHaveBeenCalled();
    });
});

describe('obtenerParteDiario y listarPartesDiarios (restricciones por rol)', () => {
    const asignacionDe = (llamada: number, metodo: 'findOne' | 'findAll') =>
        ((vi.mocked(ParteDiario[metodo]).mock.calls[llamada][0] as unknown as Opciones).include[0]);

    it('sin restricciones incluye la asignación sin filtrarla', async () => {
        vi.mocked(ParteDiario.findOne).mockResolvedValue({ id: 1 } as never);

        await obtenerParteDiario(1);

        expect(asignacionDe(0, 'findOne')).toEqual({ model: Asignacion, as: 'asignacion' });
    });

    it('lanza 404 si no existe', async () => {
        vi.mocked(ParteDiario.findOne).mockResolvedValue(null);

        const error = await capturarError(obtenerParteDiario(1));

        expect((error as AppError).message).toBe('Parte diario no encontrado');
    });

    it('un familiar solo ve partes de asignaciones de sus pacientes vinculados', async () => {
        vi.mocked(ParteDiario.findOne).mockResolvedValue({ id: 1 } as never);

        await obtenerParteDiario(1, 500);

        const asignacion = asignacionDe(0, 'findOne');

        expect(enIds((asignacion.where as Record<string, unknown>).paciente_id)).toEqual([1, 2]);
        expect(asignacion.required).toBe(true);
    });

    it('una cuidadora solo ve partes de sus propias asignaciones', async () => {
        vi.mocked(ParteDiario.findOne).mockResolvedValue({ id: 1 } as never);

        await obtenerParteDiario(1, undefined, 600);

        expect(asignacionDe(0, 'findOne')).toMatchObject({ where: { cuidador_id: 40 }, required: true });
    });

    it('listar ordena por fecha descendente y desempata por id', async () => {
        await listarPartesDiarios();

        expect(vi.mocked(ParteDiario.findAll).mock.calls[0][0]).toMatchObject({
            order: [['fecha', 'DESC'], ['id', 'ASC']]
        });
    });

    it('listar también restringe por rol', async () => {
        await listarPartesDiarios(undefined, 600);

        expect(asignacionDe(0, 'findAll')).toMatchObject({ where: { cuidador_id: 40 }, required: true });
    });
});

describe('listarPartesDiariosPaginado', () => {
    it('devuelve { datos, paginacion } y calcula el offset', async () => {
        vi.mocked(ParteDiario.findAndCountAll).mockResolvedValue({ rows: [{ id: 1 }], count: 21 } as never);

        const resultado = await listarPartesDiariosPaginado({ page: 3, limit: 10 });

        expect(opciones()).toMatchObject({ limit: 10, offset: 20, distinct: true });
        expect(resultado).toEqual({
            datos: [{ id: 1 }],
            paginacion: { pagina: 3, limite: 10, total: 21, totalPaginas: 3 }
        });
    });

    it('por defecto ordena por fecha descendente', async () => {
        await listarPartesDiariosPaginado({ page: 1, limit: 10 });

        expect(opciones().order).toEqual([['fecha', 'DESC'], ['id', 'ASC']]);
    });

    it('filtra por asignación y por una fecha exacta', async () => {
        await listarPartesDiariosPaginado({ page: 1, limit: 10, asignacion_id: 4, fecha: '2026-11-30' });

        expect(opciones().where).toMatchObject({ asignacion_id: 4, fecha: '2026-11-30' });
    });

    it('la fecha exacta tiene prioridad sobre el rango', async () => {
        await listarPartesDiariosPaginado({
            page: 1,
            limit: 10,
            fecha: '2026-11-30',
            fechaDesde: '2026-11-01',
            fechaHasta: '2026-11-15'
        });

        expect(opciones().where.fecha).toBe('2026-11-30');
    });

    it('arma un rango con fechaDesde y/o fechaHasta', async () => {
        await listarPartesDiariosPaginado({ page: 1, limit: 10, fechaDesde: '2026-11-01', fechaHasta: '2026-11-15' });
        const completo = opciones().where.fecha as Record<symbol, string>;

        vi.mocked(ParteDiario.findAndCountAll).mockClear();
        await listarPartesDiariosPaginado({ page: 1, limit: 10, fechaDesde: '2026-11-01' });
        const soloDesde = opciones().where.fecha as Record<symbol, string>;

        expect(completo[Op.gte]).toBe('2026-11-01');
        expect(completo[Op.lte]).toBe('2026-11-15');
        expect(soloDesde[Op.gte]).toBe('2026-11-01');
        expect(soloDesde[Op.lte]).toBeUndefined();
    });

    it('filtra por ánimo (parcial) y busca en los seis campos de texto', async () => {
        await listarPartesDiariosPaginado({ page: 1, limit: 10, animo: 'buen', search: 'dolor' });

        expect(opciones().where.animo).toEqual({ [Op.iLike]: '%buen%' });
        expect(opciones().where[Op.or]).toHaveLength(6);
    });

    it('para una cuidadora restringe a sus asignaciones', async () => {
        await listarPartesDiariosPaginado({ page: 1, limit: 10 }, undefined, 600);

        expect(opciones().include[0]).toMatchObject({ where: { cuidador_id: 40 }, required: true });
    });

    it('para un familiar restringe a los pacientes vinculados', async () => {
        await listarPartesDiariosPaginado({ page: 1, limit: 10 }, 500);

        expect(enIds((opciones().include[0].where as Record<string, unknown>).paciente_id)).toEqual([1, 2]);
    });

    it('ordena por un campo permitido ASC; uno inválido cae en fecha', async () => {
        await listarPartesDiariosPaginado({ page: 1, limit: 10, sortBy: 'animo', order: 'ASC' });
        expect(opciones().order).toEqual([['animo', 'ASC'], ['id', 'ASC']]);

        vi.mocked(ParteDiario.findAndCountAll).mockClear();
        await listarPartesDiariosPaginado({ page: 1, limit: 10, sortBy: 'x; drop' });
        expect(opciones().order).toEqual([['fecha', 'DESC'], ['id', 'ASC']]);
    });
});

describe('actualizarParteDiario', () => {
    it('sin cuidadora busca por id', async () => {
        const parte = crearRegistroFake({ id: 1 });
        vi.mocked(ParteDiario.findByPk).mockResolvedValue(parte as never);

        const resultado = await actualizarParteDiario(1, { animo: 'regular' });

        expect(parte.update).toHaveBeenCalledWith({ animo: 'regular' });
        expect(resultado).toBe(parte);
    });

    it('lanza 404 si no existe', async () => {
        vi.mocked(ParteDiario.findByPk).mockResolvedValue(null);

        const error = await capturarError(actualizarParteDiario(1, { animo: 'x' }));

        expect((error as AppError).statusCode).toBe(404);
    });

    it('una cuidadora solo edita partes de sus asignaciones', async () => {
        vi.mocked(ParteDiario.findOne).mockResolvedValue(crearRegistroFake({ id: 1 }) as never);

        await actualizarParteDiario(1, { animo: 'x' }, 99);

        const { include } = vi.mocked(ParteDiario.findOne).mock.calls[0][0] as unknown as Opciones;

        expect(include[0]).toMatchObject({ where: { cuidador_id: 40 }, required: true });
    });

    it('si el parte es de otra cuidadora responde 404 y no modifica nada', async () => {
        vi.mocked(ParteDiario.findOne).mockResolvedValue(null);

        const error = await capturarError(actualizarParteDiario(1, { animo: 'x' }, 99));

        expect((error as AppError).statusCode).toBe(404);
    });

    it('al cambiar la asignación valida que exista (y que sea de la cuidadora)', async () => {
        const parte = crearRegistroFake({ id: 1 });
        vi.mocked(ParteDiario.findOne).mockResolvedValue(parte as never);
        vi.mocked(Asignacion.findOne).mockResolvedValue(null);

        const error = await capturarError(actualizarParteDiario(1, { asignacion_id: 8 }, 99));

        expect(Asignacion.findOne).toHaveBeenCalledWith({ where: { id: 8, cuidador_id: 40 } });
        expect((error as AppError).statusCode).toBe(404);
        expect(parte.update).not.toHaveBeenCalled();
    });

    it('permite cambiar a una asignación válida', async () => {
        const parte = crearRegistroFake({ id: 1 });
        vi.mocked(ParteDiario.findByPk).mockResolvedValue(parte as never);
        vi.mocked(Asignacion.findOne).mockResolvedValue({ id: 8 } as never);

        await actualizarParteDiario(1, { asignacion_id: 8 });

        expect(parte.update).toHaveBeenCalledWith({ asignacion_id: 8 });
    });
});

describe('eliminarParteDiario', () => {
    it('elimina el parte', async () => {
        const parte = crearRegistroFake({ id: 1 });
        vi.mocked(ParteDiario.findByPk).mockResolvedValue(parte as never);

        await eliminarParteDiario(1);

        expect(parte.destroy).toHaveBeenCalledTimes(1);
    });

    it('lanza 404 si no existe', async () => {
        vi.mocked(ParteDiario.findByPk).mockResolvedValue(null);

        const error = await capturarError(eliminarParteDiario(1));

        expect((error as AppError).statusCode).toBe(404);
    });
});

describe('generarReportePartesDiarios', () => {
    it('trae todos los registros filtrados y arma las filas (fecha recortada a YYYY-MM-DD)', async () => {
        vi.mocked(ParteDiario.findAndCountAll).mockResolvedValue({
            rows: [
                { id: 1, asignacion_id: 4, fecha: '2026-11-30T00:00:00.000Z', animo: 'bueno', alimentacion: null, descanso: null, higiene: null, novedades: 'Ninguna', observaciones: null },
                { id: 2, asignacion_id: 4, fecha: null, animo: null, alimentacion: null, descanso: null, higiene: null, novedades: null, observaciones: null }
            ],
            count: 2
        } as never);

        const reporte = await generarReportePartesDiarios({ animo: 'bue' }, undefined, 600);

        expect(opciones()).toMatchObject({ limit: 10000, offset: 0 });
        expect(opciones().include[0]).toMatchObject({ where: { cuidador_id: 40 } });
        expect(reporte.titulo).toBe('Partes diarios');
        expect(reporte.filas[0]).toEqual({
            id: 1,
            asignacion_id: 4,
            fecha: '2026-11-30',
            animo: 'bueno',
            alimentacion: '',
            descanso: '',
            higiene: '',
            novedades: 'Ninguna',
            observaciones: ''
        });
        expect(reporte.filas[1].fecha).toBe('');
    });
});
