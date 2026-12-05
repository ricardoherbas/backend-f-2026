import { Op } from 'sequelize';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Turno } from '../../models';
import { obtenerCuidadoraPorPersona } from '../../services/asignacion.service';
import {
    actualizarTurno,
    crearTurno,
    eliminarTurno,
    generarReporteTurnos,
    listarTurnos,
    listarTurnosPaginado,
    obtenerTurno
} from '../../services/turno.service';
import { AppError } from '../../utils/app-error';
import { capturarError, crearRegistroFake } from '../helpers/modelos.mock';

vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});

// turno.service solo usa de asignacion.service la búsqueda de la cuidadora de una persona.
vi.mock('../../services/asignacion.service', () => ({
    obtenerCuidadoraPorPersona: vi.fn()
}));

const turno = (id: number, cambios: object = {}) => ({
    id,
    dia_semana: 'lunes',
    hora_inicio: '08:00:00',
    hora_fin: '16:00:00',
    activo: true,
    ...cambios
});

const opciones = () => vi.mocked(Turno.findAndCountAll).mock.calls[0][0] as {
    where: Record<symbol | string, unknown>;
    include: Array<{ required: boolean; where: Record<string, unknown> }>;
    limit: number;
    offset: number;
    order: unknown;
    distinct: boolean;
};

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(Turno.findAndCountAll).mockResolvedValue({ rows: [], count: 0 } as never);
    vi.mocked(obtenerCuidadoraPorPersona).mockResolvedValue({ id: 40 } as never);
});

describe('crearTurno', () => {
    it('crea el turno activo por defecto', async () => {
        await crearTurno({ dia_semana: 'lunes', hora_inicio: '08:00', hora_fin: '16:00' });

        expect(Turno.create).toHaveBeenCalledWith({
            dia_semana: 'lunes',
            hora_inicio: '08:00',
            hora_fin: '16:00',
            activo: true
        });
    });

    it('respeta activo=false', async () => {
        await crearTurno({ dia_semana: 'lunes', hora_inicio: '08:00', hora_fin: '16:00', activo: false });

        expect(vi.mocked(Turno.create).mock.calls[0][0]).toMatchObject({ activo: false });
    });
});

describe('obtenerTurno', () => {
    it('sin cuidadora busca por id', async () => {
        const encontrado = turno(1);
        vi.mocked(Turno.findByPk).mockResolvedValue(encontrado as never);

        await expect(obtenerTurno(1)).resolves.toBe(encontrado);
        expect(obtenerCuidadoraPorPersona).not.toHaveBeenCalled();
    });

    it('lanza 404 si no existe', async () => {
        vi.mocked(Turno.findByPk).mockResolvedValue(null);

        const error = await capturarError(obtenerTurno(1));

        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).statusCode).toBe(404);
        expect((error as AppError).message).toBe('Turno no encontrado');
    });

    it('con cuidadora solo devuelve turnos con una asignación activa suya', async () => {
        vi.mocked(Turno.findOne).mockResolvedValue(turno(1) as never);

        await obtenerTurno(1, 99);

        expect(obtenerCuidadoraPorPersona).toHaveBeenCalledWith(99);
        const { where, include } = vi.mocked(Turno.findOne).mock.calls[0][0] as never as {
            where: object;
            include: Array<{ required: boolean; where: object }>;
        };

        expect(where).toEqual({ id: 1 });
        expect(include[0].required).toBe(true);
        expect(include[0].where).toEqual({ cuidador_id: 40, activo: true });
    });

    it('con cuidadora devuelve 404 si el turno no es suyo', async () => {
        vi.mocked(Turno.findOne).mockResolvedValue(null);

        const error = await capturarError(obtenerTurno(1, 99));

        expect((error as AppError).statusCode).toBe(404);
    });
});

describe('listarTurnos', () => {
    it('sin cuidadora lista todo ordenado por id', async () => {
        await listarTurnos();

        expect(Turno.findAll).toHaveBeenCalledWith({ order: [['id', 'ASC']] });
    });

    it('con cuidadora solo lista los turnos de sus asignaciones activas', async () => {
        await listarTurnos(99);

        const { include } = vi.mocked(Turno.findAll).mock.calls[0][0] as never as {
            include: Array<{ required: boolean; where: object }>;
        };

        expect(include[0].where).toEqual({ cuidador_id: 40, activo: true });
        expect(include[0].required).toBe(true);
    });
});

describe('listarTurnosPaginado', () => {
    it('devuelve { data, total, page, limit, totalPages } y calcula el offset', async () => {
        vi.mocked(Turno.findAndCountAll).mockResolvedValue({ rows: [turno(1)], count: 25 } as never);

        const resultado = await listarTurnosPaginado({ page: 2, limit: 10 });

        expect(opciones()).toMatchObject({ limit: 10, offset: 10, distinct: true });
        expect(resultado).toEqual({ data: [turno(1)], total: 25, page: 2, limit: 10, totalPages: 3 });
    });

    it('aplica los filtros por día y estado', async () => {
        await listarTurnosPaginado({ page: 1, limit: 10, dia_semana: 'martes', activo: false });

        expect(opciones().where.dia_semana).toBe('martes');
        expect(opciones().where.activo).toBe(false);
    });

    it('la búsqueda mira el día y las dos horas', async () => {
        await listarTurnosPaginado({ page: 1, limit: 10, search: 'lun' });

        expect(opciones().where[Op.or]).toHaveLength(3);
    });

    it('sin filtros no arma condiciones y no incluye asignaciones', async () => {
        await listarTurnosPaginado({ page: 1, limit: 10 });

        expect(Reflect.ownKeys(opciones().where)).toHaveLength(0);
        expect(opciones().include).toEqual([]);
        expect(obtenerCuidadoraPorPersona).not.toHaveBeenCalled();
    });

    it('ordena por un campo permitido; uno inválido cae en id', async () => {
        await listarTurnosPaginado({ page: 1, limit: 10, sortBy: 'hora_inicio', order: 'DESC' });
        expect(opciones().order).toEqual([['hora_inicio', 'DESC'], ['id', 'ASC']]);

        vi.mocked(Turno.findAndCountAll).mockClear();
        await listarTurnosPaginado({ page: 1, limit: 10, sortBy: 'drop table' });
        expect(opciones().order).toEqual([['id', 'ASC'], ['id', 'ASC']]);
    });

    it('para una cuidadora restringe a sus asignaciones activas', async () => {
        await listarTurnosPaginado({ page: 1, limit: 10, personaIdCuidadora: 99 });

        expect(obtenerCuidadoraPorPersona).toHaveBeenCalledWith(99);
        expect(opciones().include[0]).toMatchObject({ required: true, where: { cuidador_id: 40, activo: true } });
    });
});

describe('actualizarTurno', () => {
    const existente = () => crearRegistroFake(turno(1));

    it('lanza 404 si no existe', async () => {
        vi.mocked(Turno.findByPk).mockResolvedValue(null);

        const error = await capturarError(actualizarTurno(1, { dia_semana: 'martes' }));

        expect((error as AppError).statusCode).toBe(404);
    });

    it('actualiza cuando las horas son coherentes', async () => {
        const registro = existente();
        vi.mocked(Turno.findByPk).mockResolvedValue(registro as never);

        const resultado = await actualizarTurno(1, { hora_inicio: '09:00', hora_fin: '17:00' });

        expect(registro.update).toHaveBeenCalledWith({ hora_inicio: '09:00', hora_fin: '17:00' });
        expect(resultado).toBe(registro);
    });

    it('rechaza con 400 una hora de fin igual o anterior a la de inicio', async () => {
        const registro = existente();
        vi.mocked(Turno.findByPk).mockResolvedValue(registro as never);

        const igual = await capturarError(actualizarTurno(1, { hora_inicio: '10:00', hora_fin: '10:00' }));
        const anterior = await capturarError(actualizarTurno(1, { hora_inicio: '10:00', hora_fin: '09:00' }));

        expect((igual as AppError).statusCode).toBe(400);
        expect((anterior as AppError).message).toBe('La hora de fin debe ser posterior a la hora de inicio');
        expect(registro.update).not.toHaveBeenCalled();
    });

    it('si solo cambia una hora, la compara con la guardada (formato HH:MM contra HH:MM:SS)', async () => {
        const registro = existente(); // 08:00:00 - 16:00:00
        vi.mocked(Turno.findByPk).mockResolvedValue(registro as never);

        const error = await capturarError(actualizarTurno(1, { hora_inicio: '17:00' }));

        expect((error as AppError).statusCode).toBe(400);

        await expect(actualizarTurno(1, { hora_fin: '18:00' })).resolves.toBe(registro);
    });

    it('permite editar otros campos sin tocar las horas', async () => {
        const registro = existente();
        vi.mocked(Turno.findByPk).mockResolvedValue(registro as never);

        await actualizarTurno(1, { activo: false });

        expect(registro.update).toHaveBeenCalledWith({ activo: false });
    });
});

describe('eliminarTurno', () => {
    it('elimina el registro', async () => {
        const registro = crearRegistroFake(turno(1));
        vi.mocked(Turno.findByPk).mockResolvedValue(registro as never);

        await eliminarTurno(1);

        expect(registro.destroy).toHaveBeenCalledTimes(1);
    });

    it('lanza 404 si no existe', async () => {
        vi.mocked(Turno.findByPk).mockResolvedValue(null);

        const error = await capturarError(eliminarTurno(1));

        expect((error as AppError).statusCode).toBe(404);
    });
});

describe('generarReporteTurnos', () => {
    it('trae todos los registros filtrados y muestra Sí/No en "Activo"', async () => {
        vi.mocked(Turno.findAndCountAll).mockResolvedValue({
            rows: [turno(1), turno(2, { activo: false })],
            count: 2
        } as never);

        const reporte = await generarReporteTurnos({ dia_semana: 'lunes' });

        expect(opciones()).toMatchObject({ limit: 10000, offset: 0 });
        expect(opciones().where.dia_semana).toBe('lunes');
        expect(reporte.titulo).toBe('Turnos');
        expect(reporte.columnas.map((c) => c.encabezado)).toEqual([
            'ID',
            'Día',
            'Hora de inicio',
            'Hora de fin',
            'Activo'
        ]);
        expect(reporte.filas.map((f) => f.activo)).toEqual(['Sí', 'No']);
    });
});
