import { Op } from 'sequelize';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Medicamento, Paciente, Tratamiento } from '../../models';
import { obtenerPacientesAsignados } from '../../services/asignacion.service';
import {
    actualizarTratamiento,
    crearTratamiento,
    eliminarTratamiento,
    generarReporteTratamientos,
    listarTratamientos,
    listarTratamientosPaginado,
    obtenerTratamiento
} from '../../services/tratamiento.service';
import { obtenerPacientesVinculados } from '../../services/vinculoFamiliar.service';
import { AppError } from '../../utils/app-error';
import { capturarError, crearRegistroFake } from '../helpers/modelos.mock';

vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});
vi.mock('../../services/vinculoFamiliar.service', () => ({ obtenerPacientesVinculados: vi.fn() }));
vi.mock('../../services/asignacion.service', () => ({ obtenerPacientesAsignados: vi.fn() }));

type Opciones = {
    where: Record<symbol | string, unknown>;
    include: unknown[];
    order: unknown;
    limit: number;
    offset: number;
    distinct: boolean;
};

const opciones = () => vi.mocked(Tratamiento.findAndCountAll).mock.calls[0][0] as unknown as Opciones;
const enIds = (valor: unknown) => (valor as Record<symbol, unknown>)[Op.in];

const datos = { paciente_id: 1, medicamento_id: 2, dosis: '1 comprimido', frecuencia: 'cada 8 hs' };

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(Tratamiento.findAndCountAll).mockResolvedValue({ rows: [], count: 0 } as never);
    vi.mocked(obtenerPacientesVinculados).mockResolvedValue([1, 2]);
    vi.mocked(obtenerPacientesAsignados).mockResolvedValue([3]);
});

describe('crearTratamiento', () => {
    it('lanza 404 si el paciente no existe', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValue(null);

        const error = await capturarError(crearTratamiento(datos));

        expect((error as AppError).statusCode).toBe(404);
        expect((error as AppError).message).toBe('El paciente no existe');
        expect(Tratamiento.create).not.toHaveBeenCalled();
    });

    it('lanza 404 si el medicamento no existe', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValue({ id: 1 } as never);
        vi.mocked(Medicamento.findByPk).mockResolvedValue(null);

        const error = await capturarError(crearTratamiento(datos));

        expect((error as AppError).message).toBe('El medicamento no existe');
    });

    it('crea el tratamiento activo y con null en los opcionales ausentes', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValue({ id: 1 } as never);
        vi.mocked(Medicamento.findByPk).mockResolvedValue({ id: 2 } as never);

        await crearTratamiento(datos);

        expect(Tratamiento.create).toHaveBeenCalledWith({
            ...datos,
            horario: null,
            desde: null,
            hasta: null,
            activa: true
        });
    });

    it('respeta activa=false y las fechas enviadas', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValue({ id: 1 } as never);
        vi.mocked(Medicamento.findByPk).mockResolvedValue({ id: 2 } as never);

        const desde = new Date('2026-01-01T00:00:00.000Z');
        const hasta = new Date('2026-02-01T00:00:00.000Z');

        await crearTratamiento({ ...datos, horario: '08:00', desde, hasta, activa: false });

        expect(Tratamiento.create).toHaveBeenCalledWith({
            ...datos,
            horario: '08:00',
            desde,
            hasta,
            activa: false
        });
    });
});

describe('obtenerTratamiento y listarTratamientos (restricciones por rol)', () => {
    it('busca por id incluyendo paciente (con persona) y medicamento', async () => {
        const encontrado = { id: 5 };
        vi.mocked(Tratamiento.findOne).mockResolvedValue(encontrado as never);

        await expect(obtenerTratamiento(5)).resolves.toBe(encontrado);

        const consulta = vi.mocked(Tratamiento.findOne).mock.calls[0][0] as unknown as Opciones;

        expect(consulta.where).toEqual({ id: 5 });
        expect(consulta.include).toHaveLength(2);
    });

    it('lanza 404 si no existe', async () => {
        vi.mocked(Tratamiento.findOne).mockResolvedValue(null);

        const error = await capturarError(obtenerTratamiento(5));

        expect((error as AppError).statusCode).toBe(404);
        expect((error as AppError).message).toBe('Tratamiento no encontrado');
    });

    it('un familiar solo encuentra tratamientos de sus pacientes vinculados', async () => {
        vi.mocked(Tratamiento.findOne).mockResolvedValue({ id: 5 } as never);

        await obtenerTratamiento(5, 500);

        const { where } = vi.mocked(Tratamiento.findOne).mock.calls[0][0] as unknown as Opciones;

        expect(enIds(where.paciente_id)).toEqual([1, 2]);
        expect(where.id).toBe(5);
    });

    it('una cuidadora solo encuentra tratamientos de sus pacientes asignados', async () => {
        vi.mocked(Tratamiento.findOne).mockResolvedValue({ id: 5 } as never);

        await obtenerTratamiento(5, undefined, 600);

        const { where } = vi.mocked(Tratamiento.findOne).mock.calls[0][0] as unknown as Opciones;

        expect(enIds(where.paciente_id)).toEqual([3]);
    });

    it('listar sin restricciones trae todo ordenado por id', async () => {
        await listarTratamientos();

        expect(Tratamiento.findAll).toHaveBeenCalledWith(
            expect.objectContaining({ where: {}, order: [['id', 'ASC']] })
        );
    });

    it('listar limita por rol (familiar o cuidadora)', async () => {
        await listarTratamientos(500);
        await listarTratamientos(undefined, 600);

        const [familiar, cuidadora] = vi.mocked(Tratamiento.findAll).mock.calls.map(
            ([o]) => (o as unknown as Opciones).where
        );

        expect(enIds(familiar.paciente_id)).toEqual([1, 2]);
        expect(enIds(cuidadora.paciente_id)).toEqual([3]);
    });
});

describe('listarTratamientosPaginado', () => {
    it('devuelve { datos, paginacion } y calcula el offset', async () => {
        vi.mocked(Tratamiento.findAndCountAll).mockResolvedValue({ rows: [{ id: 11 }], count: 21 } as never);

        const resultado = await listarTratamientosPaginado({ page: 3, limit: 10 });

        expect(opciones()).toMatchObject({ limit: 10, offset: 20, distinct: true });
        expect(resultado).toEqual({
            datos: [{ id: 11 }],
            paginacion: { pagina: 3, limite: 10, total: 21, totalPaginas: 3 }
        });
    });

    it('sin filtros no arma condiciones', async () => {
        await listarTratamientosPaginado({ page: 1, limit: 10 });

        expect(Reflect.ownKeys(opciones().where)).toHaveLength(0);
    });

    it('aplica los filtros por paciente, medicamento y estado', async () => {
        await listarTratamientosPaginado({ page: 1, limit: 10, paciente_id: 1, medicamento_id: 2, activa: false });

        expect(opciones().where).toMatchObject({ paciente_id: 1, medicamento_id: 2, activa: false });
    });

    it('la búsqueda mira dosis, frecuencia, medicamento y datos de la persona', async () => {
        await listarTratamientosPaginado({ page: 1, limit: 10, search: 'ibu' });

        const condiciones = opciones().where[Op.or] as Array<Record<string, unknown>>;

        expect(condiciones).toHaveLength(6);
        expect(condiciones.map((c) => Object.keys(c)[0])).toEqual([
            'dosis',
            'frecuencia',
            '$medicamento.nombre$',
            '$paciente.persona.nombre$',
            '$paciente.persona.apellido$',
            '$paciente.persona.dni$'
        ]);
    });

    it('un familiar no puede ampliar su alcance filtrando por otro paciente (el filtro pisa la restricción solo si coincide)', async () => {
        await listarTratamientosPaginado({ page: 1, limit: 10 }, 500);

        expect(enIds(opciones().where.paciente_id)).toEqual([1, 2]);
    });

    it('ordena por un campo permitido; uno inválido cae en id', async () => {
        await listarTratamientosPaginado({ page: 1, limit: 10, sortBy: 'desde', order: 'DESC' });
        expect(opciones().order).toEqual([['desde', 'DESC'], ['id', 'ASC']]);

        vi.mocked(Tratamiento.findAndCountAll).mockClear();
        await listarTratamientosPaginado({ page: 1, limit: 10, sortBy: 'x; drop' });
        expect(opciones().order).toEqual([['id', 'ASC'], ['id', 'ASC']]);
    });
});

describe('actualizarTratamiento / eliminarTratamiento', () => {
    it('lanza 404 si el tratamiento no existe', async () => {
        vi.mocked(Tratamiento.findByPk).mockResolvedValue(null);

        const error = await capturarError(actualizarTratamiento(1, { dosis: '2' }));

        expect((error as AppError).statusCode).toBe(404);
    });

    it('valida que el paciente nuevo exista', async () => {
        vi.mocked(Tratamiento.findByPk).mockResolvedValue(crearRegistroFake({ id: 1 }) as never);
        vi.mocked(Paciente.findByPk).mockResolvedValue(null);

        const error = await capturarError(actualizarTratamiento(1, { paciente_id: 9 }));

        expect((error as AppError).message).toBe('El paciente no existe');
    });

    it('valida que el medicamento nuevo exista', async () => {
        vi.mocked(Tratamiento.findByPk).mockResolvedValue(crearRegistroFake({ id: 1 }) as never);
        vi.mocked(Medicamento.findByPk).mockResolvedValue(null);

        const error = await capturarError(actualizarTratamiento(1, { medicamento_id: 9 }));

        expect((error as AppError).message).toBe('El medicamento no existe');
    });

    it('si no cambia paciente ni medicamento, no los consulta', async () => {
        const registro = crearRegistroFake({ id: 1 });
        vi.mocked(Tratamiento.findByPk).mockResolvedValue(registro as never);

        const resultado = await actualizarTratamiento(1, { dosis: '2 comprimidos' });

        expect(Paciente.findByPk).not.toHaveBeenCalled();
        expect(Medicamento.findByPk).not.toHaveBeenCalled();
        expect(registro.update).toHaveBeenCalledWith({ dosis: '2 comprimidos' });
        expect(resultado).toBe(registro);
    });

    it('elimina el tratamiento', async () => {
        const registro = crearRegistroFake({ id: 1 });
        vi.mocked(Tratamiento.findByPk).mockResolvedValue(registro as never);

        await eliminarTratamiento(1);

        expect(registro.destroy).toHaveBeenCalledTimes(1);
    });

    it('eliminar lanza 404 si no existe', async () => {
        vi.mocked(Tratamiento.findByPk).mockResolvedValue(null);

        const error = await capturarError(eliminarTratamiento(1));

        expect((error as AppError).statusCode).toBe(404);
    });
});

describe('generarReporteTratamientos', () => {
    it('trae todos los registros filtrados y arma las filas', async () => {
        const conJson = (json: object) => ({ toJSON: () => json });
        vi.mocked(Tratamiento.findAndCountAll).mockResolvedValue({
            rows: [
                conJson({
                    id: 1,
                    dosis: '1 comprimido',
                    frecuencia: 'cada 8 hs',
                    horario: '08:00',
                    desde: '2026-01-01',
                    hasta: null,
                    activa: true,
                    paciente: { persona: { nombre: 'Ana', apellido: 'Pérez', dni: '30111222' } },
                    medicamento: { nombre: 'Ibuprofeno', presentacion: 'Comprimidos' }
                }),
                conJson({ id: 2, dosis: '5 ml', frecuencia: 'diaria', horario: null, desde: null, hasta: null, activa: false })
            ],
            count: 2
        } as never);

        const reporte = await generarReporteTratamientos({ activa: true }, 500);

        expect(opciones()).toMatchObject({ limit: 10000, offset: 0 });
        expect(enIds(opciones().where.paciente_id)).toEqual([1, 2]);
        expect(reporte.titulo).toBe('Tratamientos');
        expect(reporte.filas).toEqual([
            {
                id: 1,
                paciente: 'Pérez, Ana',
                dni: '30111222',
                medicamento: 'Ibuprofeno',
                dosis: '1 comprimido',
                frecuencia: 'cada 8 hs',
                horario: '08:00',
                desde: '2026-01-01',
                hasta: '',
                activa: 'Sí'
            },
            {
                id: 2,
                paciente: '',
                dni: '',
                medicamento: '',
                dosis: '5 ml',
                frecuencia: 'diaria',
                horario: '',
                desde: '',
                hasta: '',
                activa: 'No'
            }
        ]);
    });
});
