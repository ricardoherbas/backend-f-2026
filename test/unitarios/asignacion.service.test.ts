import { Op } from 'sequelize';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Asignacion, Cuidadora, Paciente, Turno } from '../../models';
import {
    actualizarAsignacion,
    crearAsignacion,
    eliminarAsignacion,
    generarReporteAsignaciones,
    listarAsignaciones,
    listarAsignacionesPaginado,
    obtenerAsignacion,
    obtenerCuidadoraPorPersona,
    obtenerPacientesAsignados
} from '../../services/asignacion.service';
import { AppError } from '../../utils/app-error';
import { capturarError, crearRegistroFake } from '../helpers/modelos.mock';

vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});

type Opciones = {
    where: Record<symbol | string, unknown>;
    include: unknown[];
    order: unknown;
    limit: number;
    offset: number;
    distinct: boolean;
};

const opciones = () => vi.mocked(Asignacion.findAndCountAll).mock.calls[0][0] as unknown as Opciones;

const datos = { turno_id: 1, cuidador_id: 2, paciente_id: 3 };

/** Turno, cuidadora y paciente existen. */
const relacionesValidas = () => {
    vi.mocked(Turno.findByPk).mockResolvedValue({ id: 1 } as never);
    vi.mocked(Cuidadora.findByPk).mockResolvedValue({ id: 2 } as never);
    vi.mocked(Paciente.findByPk).mockResolvedValue({ id: 3 } as never);
};

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(Asignacion.findAndCountAll).mockResolvedValue({ rows: [], count: 0 } as never);
    vi.mocked(Cuidadora.findOne).mockResolvedValue({ id: 40 } as never);
});

describe('crearAsignacion', () => {
    it.each([
        ['el turno', () => vi.mocked(Turno.findByPk).mockResolvedValue(null), 'El turno no existe'],
        ['la cuidadora', () => vi.mocked(Cuidadora.findByPk).mockResolvedValue(null), 'La cuidadora no existe'],
        ['el paciente', () => vi.mocked(Paciente.findByPk).mockResolvedValue(null), 'El paciente no existe']
    ])('lanza 404 si %s no existe', async (_cual, quitar, mensaje) => {
        relacionesValidas();
        quitar();

        const error = await capturarError(crearAsignacion(datos));

        expect((error as AppError).statusCode).toBe(404);
        expect((error as AppError).message).toBe(mensaje);
        expect(Asignacion.create).not.toHaveBeenCalled();
    });

    it('lanza 409 si ya existe la misma combinación turno + cuidadora + paciente', async () => {
        relacionesValidas();
        vi.mocked(Asignacion.findOne).mockResolvedValue({ id: 9 } as never);

        const error = await capturarError(crearAsignacion(datos));

        expect((error as AppError).statusCode).toBe(409);
        expect((error as AppError).message).toBe('La asignación ya existe');
        expect(Asignacion.findOne).toHaveBeenCalledWith({ where: datos });
    });

    it('crea la asignación activa por defecto', async () => {
        relacionesValidas();
        vi.mocked(Asignacion.findOne).mockResolvedValue(null);

        await crearAsignacion(datos);

        expect(Asignacion.create).toHaveBeenCalledWith({ ...datos, activo: true });
    });

    it('respeta activo=false', async () => {
        relacionesValidas();
        vi.mocked(Asignacion.findOne).mockResolvedValue(null);

        await crearAsignacion({ ...datos, activo: false });

        expect(Asignacion.create).toHaveBeenCalledWith({ ...datos, activo: false });
    });
});

describe('obtenerCuidadoraPorPersona / obtenerPacientesAsignados', () => {
    it('devuelve la cuidadora de una persona', async () => {
        await expect(obtenerCuidadoraPorPersona(500)).resolves.toEqual({ id: 40 });
        expect(Cuidadora.findOne).toHaveBeenCalledWith({ where: { persona_id: 500 } });
    });

    it('lanza 404 si la persona no tiene perfil de cuidadora', async () => {
        vi.mocked(Cuidadora.findOne).mockResolvedValue(null);

        const error = await capturarError(obtenerCuidadoraPorPersona(500));

        expect((error as AppError).statusCode).toBe(404);
        expect((error as AppError).message).toBe('Perfil de cuidadora no encontrado');
    });

    it('devuelve los ids de pacientes con asignaciones activas, sin repetidos', async () => {
        vi.mocked(Asignacion.findAll).mockResolvedValue([{ paciente_id: 3 }, { paciente_id: 7 }] as never);

        await expect(obtenerPacientesAsignados(500)).resolves.toEqual([3, 7]);
        expect(Asignacion.findAll).toHaveBeenCalledWith({
            where: { cuidador_id: 40, activo: true },
            attributes: ['paciente_id'],
            group: ['paciente_id']
        });
    });
});

describe('obtenerAsignacion / listarAsignaciones', () => {
    it('obtiene la asignación con turno, cuidadora y paciente', async () => {
        const encontrada = { id: 1 };
        vi.mocked(Asignacion.findOne).mockResolvedValue(encontrada as never);

        await expect(obtenerAsignacion(1)).resolves.toBe(encontrada);

        const consulta = vi.mocked(Asignacion.findOne).mock.calls[0][0] as unknown as Opciones;

        expect(consulta.where).toEqual({ id: 1 });
        expect(consulta.include).toHaveLength(3);
    });

    it('lanza 404 si no existe', async () => {
        vi.mocked(Asignacion.findOne).mockResolvedValue(null);

        const error = await capturarError(obtenerAsignacion(1));

        expect((error as AppError).message).toBe('Asignación no encontrada');
    });

    it('una cuidadora solo obtiene asignaciones suyas', async () => {
        vi.mocked(Asignacion.findOne).mockResolvedValue({ id: 1 } as never);

        await obtenerAsignacion(1, 500);

        expect(vi.mocked(Asignacion.findOne).mock.calls[0][0]).toMatchObject({ where: { id: 1, cuidador_id: 40 } });
    });

    it('listar sin restricciones trae todo ordenado por id', async () => {
        await listarAsignaciones();

        expect(Asignacion.findAll).toHaveBeenCalledWith(
            expect.objectContaining({ where: {}, order: [['id', 'ASC']] })
        );
    });

    it('listar para una cuidadora trae solo las suyas', async () => {
        await listarAsignaciones(500);

        expect(vi.mocked(Asignacion.findAll).mock.calls[0][0]).toMatchObject({ where: { cuidador_id: 40 } });
    });
});

describe('listarAsignacionesPaginado', () => {
    it('devuelve { data, total, page, limit, totalPages } y calcula el offset', async () => {
        vi.mocked(Asignacion.findAndCountAll).mockResolvedValue({ rows: [{ id: 1 }], count: 25 } as never);

        const resultado = await listarAsignacionesPaginado({ page: 2, limit: 10 });

        expect(opciones()).toMatchObject({ limit: 10, offset: 10, distinct: true });
        expect(resultado).toEqual({ data: [{ id: 1 }], total: 25, page: 2, limit: 10, totalPages: 3 });
    });

    it('sin filtros no arma condiciones', async () => {
        await listarAsignacionesPaginado({ page: 1, limit: 10 });

        expect(Reflect.ownKeys(opciones().where)).toHaveLength(0);
    });

    it('aplica los filtros por turno, cuidadora, paciente y estado', async () => {
        await listarAsignacionesPaginado({ page: 1, limit: 10, turno_id: 1, cuidador_id: 2, paciente_id: 3, activo: false });

        expect(opciones().where).toMatchObject({ turno_id: 1, cuidador_id: 2, paciente_id: 3, activo: false });
    });

    it('la búsqueda mira nombre, apellido y DNI de la cuidadora y del paciente', async () => {
        await listarAsignacionesPaginado({ page: 1, limit: 10, search: 'ana' });

        const condiciones = opciones().where[Op.or] as Array<Record<string, unknown>>;

        expect(condiciones.map((c) => Object.keys(c)[0])).toEqual([
            '$cuidadora.persona.nombre$',
            '$cuidadora.persona.apellido$',
            '$cuidadora.persona.dni$',
            '$paciente.persona.nombre$',
            '$paciente.persona.apellido$',
            '$paciente.persona.dni$'
        ]);
    });

    it('para una cuidadora SIEMPRE restringe a su id, aunque pida otro cuidador_id', async () => {
        await listarAsignacionesPaginado({ page: 1, limit: 10, cuidador_id: 999, personaIdCuidadora: 500 });

        expect(opciones().where.cuidador_id).toBe(40);
    });

    it('ordena por un campo permitido; uno inválido cae en id', async () => {
        await listarAsignacionesPaginado({ page: 1, limit: 10, sortBy: 'turno_id', order: 'DESC' });
        expect(opciones().order).toEqual([['turno_id', 'DESC'], ['id', 'ASC']]);

        vi.mocked(Asignacion.findAndCountAll).mockClear();
        await listarAsignacionesPaginado({ page: 1, limit: 10, sortBy: 'x; drop' });
        expect(opciones().order).toEqual([['id', 'ASC'], ['id', 'ASC']]);
    });
});

describe('actualizarAsignacion', () => {
    const existente = () => crearRegistroFake({ id: 5, turno_id: 1, cuidador_id: 2, paciente_id: 3, activo: true });

    it('lanza 404 si no existe', async () => {
        vi.mocked(Asignacion.findByPk).mockResolvedValue(null);

        const error = await capturarError(actualizarAsignacion(5, { activo: false }));

        expect((error as AppError).statusCode).toBe(404);
    });

    it('valida las relaciones con los datos finales (lo enviado + lo guardado)', async () => {
        vi.mocked(Asignacion.findByPk).mockResolvedValue(existente() as never);
        vi.mocked(Turno.findByPk).mockResolvedValue({ id: 8 } as never);
        vi.mocked(Cuidadora.findByPk).mockResolvedValue({ id: 2 } as never);
        vi.mocked(Paciente.findByPk).mockResolvedValue({ id: 3 } as never);
        vi.mocked(Asignacion.findOne).mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 5 } as never);

        await actualizarAsignacion(5, { turno_id: 8 });

        expect(Turno.findByPk).toHaveBeenCalledWith(8);
        expect(Cuidadora.findByPk).toHaveBeenCalledWith(2);
        expect(Paciente.findByPk).toHaveBeenCalledWith(3);
    });

    it('rechaza con 404 un turno nuevo inexistente', async () => {
        vi.mocked(Asignacion.findByPk).mockResolvedValue(existente() as never);
        vi.mocked(Turno.findByPk).mockResolvedValue(null);

        const error = await capturarError(actualizarAsignacion(5, { turno_id: 8 }));

        expect((error as AppError).message).toBe('El turno no existe');
    });

    it('rechaza con 409 si la combinación ya existe en OTRA asignación', async () => {
        const registro = existente();
        vi.mocked(Asignacion.findByPk).mockResolvedValue(registro as never);
        relacionesValidas();
        vi.mocked(Asignacion.findOne).mockResolvedValue({ id: 77 } as never);

        const error = await capturarError(actualizarAsignacion(5, { turno_id: 1 }));

        expect((error as AppError).statusCode).toBe(409);
        expect(registro.update).not.toHaveBeenCalled();

        const consulta = vi.mocked(Asignacion.findOne).mock.calls[0][0] as unknown as {
            where: { id: Record<symbol, number> };
        };

        expect(consulta.where.id[Op.ne]).toBe(5);
    });

    it('actualiza y devuelve la asignación completa', async () => {
        const registro = existente();
        const completa = { id: 5, turno: {} };
        vi.mocked(Asignacion.findByPk).mockResolvedValue(registro as never);
        relacionesValidas();
        vi.mocked(Asignacion.findOne).mockResolvedValueOnce(null).mockResolvedValueOnce(completa as never);

        const resultado = await actualizarAsignacion(5, { activo: false });

        expect(registro.update).toHaveBeenCalledWith({ activo: false });
        expect(resultado).toBe(completa);
    });
});

describe('eliminarAsignacion', () => {
    it('elimina la asignación', async () => {
        const registro = crearRegistroFake({ id: 5 });
        vi.mocked(Asignacion.findByPk).mockResolvedValue(registro as never);

        await eliminarAsignacion(5);

        expect(registro.destroy).toHaveBeenCalledTimes(1);
    });

    it('lanza 404 si no existe', async () => {
        vi.mocked(Asignacion.findByPk).mockResolvedValue(null);

        const error = await capturarError(eliminarAsignacion(5));

        expect((error as AppError).statusCode).toBe(404);
    });
});

describe('generarReporteAsignaciones', () => {
    it('trae todos los registros filtrados y arma las filas', async () => {
        const conJson = (json: object) => ({ toJSON: () => json });
        vi.mocked(Asignacion.findAndCountAll).mockResolvedValue({
            rows: [
                conJson({
                    id: 1,
                    activo: true,
                    turno: { dia_semana: 'lunes', hora_inicio: '08:00:00', hora_fin: '16:00:00' },
                    cuidadora: { persona: { nombre: 'Ana', apellido: 'Pérez', dni: '30111222' } },
                    paciente: { persona: { nombre: 'Luis', apellido: 'López', dni: '27111222' } }
                }),
                conJson({ id: 2, activo: false })
            ],
            count: 2
        } as never);

        const reporte = await generarReporteAsignaciones({ activo: true });

        expect(opciones()).toMatchObject({ limit: 10000, offset: 0 });
        expect(opciones().where.activo).toBe(true);
        expect(reporte.titulo).toBe('Asignaciones');
        expect(reporte.filas).toEqual([
            {
                id: 1,
                turno: 'lunes 08:00:00 - 16:00:00',
                cuidadora: 'Pérez, Ana',
                dni_cuidadora: '30111222',
                paciente: 'López, Luis',
                dni_paciente: '27111222',
                activo: 'Sí'
            },
            { id: 2, turno: '', cuidadora: '', dni_cuidadora: '', paciente: '', dni_paciente: '', activo: 'No' }
        ]);
    });
});
