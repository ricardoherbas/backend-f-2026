import { Op } from 'sequelize';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Paciente, Persona } from '../../models';
import { obtenerPacientesAsignados } from '../../services/asignacion.service';
import {
    actualizarPaciente,
    crearPaciente,
    eliminarPaciente,
    generarReportePacientes,
    listarPacientes,
    listarPacientesPaginado,
    obtenerPaciente
} from '../../services/paciente.service';
import { obtenerPacientesVinculados } from '../../services/vinculoFamiliar.service';
import { AppError } from '../../utils/app-error';
import { capturarError, crearRegistroFake } from '../helpers/modelos.mock';

vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});

// Las restricciones por rol dependen de estos dos services: se simulan.
vi.mock('../../services/vinculoFamiliar.service', () => ({ obtenerPacientesVinculados: vi.fn() }));
vi.mock('../../services/asignacion.service', () => ({ obtenerPacientesAsignados: vi.fn() }));

type Opciones = {
    where: Record<symbol | string, unknown>;
    include: Array<{ model: unknown; as: string; required: boolean; where: Record<symbol, unknown> | undefined; attributes: string[] }>;
    order: Array<Array<unknown>>;
    limit: number;
    offset: number;
    distinct: boolean;
};

const opciones = () => vi.mocked(Paciente.findAndCountAll).mock.calls[0][0] as unknown as Opciones;

const paciente = (id: number, cambios: object = {}) => ({
    id,
    persona_id: id + 100,
    direccion: 'Calle 1',
    obra_social: 'OSDE',
    observaciones: null,
    activo: true,
    ...cambios
});

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(Paciente.findAndCountAll).mockResolvedValue({ rows: [], count: 0 } as never);
    vi.mocked(obtenerPacientesVinculados).mockResolvedValue([1, 2]);
    vi.mocked(obtenerPacientesAsignados).mockResolvedValue([3]);
});

describe('crearPaciente', () => {
    const datos = { persona_id: 101 };

    it('lanza 404 si la persona no existe', async () => {
        vi.mocked(Persona.findByPk).mockResolvedValue(null);

        const error = await capturarError(crearPaciente(datos));

        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).statusCode).toBe(404);
        expect((error as AppError).message).toBe('La persona no existe');
    });

    it('lanza 409 si la persona ya es paciente', async () => {
        vi.mocked(Persona.findByPk).mockResolvedValue({ id: 101 } as never);
        vi.mocked(Paciente.findOne).mockResolvedValue({ id: 1 } as never);

        const error = await capturarError(crearPaciente(datos));

        expect((error as AppError).statusCode).toBe(409);
        expect((error as AppError).message).toBe('La persona ya es paciente');
        expect(Paciente.create).not.toHaveBeenCalled();
    });

    it('crea el paciente activo y con null en los opcionales ausentes', async () => {
        vi.mocked(Persona.findByPk).mockResolvedValue({ id: 101 } as never);
        vi.mocked(Paciente.findOne).mockResolvedValue(null);

        await crearPaciente(datos);

        expect(Paciente.findOne).toHaveBeenCalledWith({ where: { persona_id: 101 } });
        expect(Paciente.create).toHaveBeenCalledWith({
            persona_id: 101,
            direccion: null,
            obra_social: null,
            observaciones: null,
            activo: true
        });
    });

    it('conserva los datos opcionales enviados', async () => {
        vi.mocked(Persona.findByPk).mockResolvedValue({ id: 101 } as never);
        vi.mocked(Paciente.findOne).mockResolvedValue(null);

        await crearPaciente({ ...datos, direccion: 'Calle 1', obra_social: 'OSDE', observaciones: 'Alérgico' });

        expect(Paciente.create).toHaveBeenCalledWith({
            persona_id: 101,
            direccion: 'Calle 1',
            obra_social: 'OSDE',
            observaciones: 'Alérgico',
            activo: true
        });
    });
});

describe('obtenerPaciente (restricciones por rol)', () => {
    it('devuelve el paciente con nombre y apellido de la persona', async () => {
        const encontrado = paciente(1);
        vi.mocked(Paciente.findByPk).mockResolvedValue(encontrado as never);

        await expect(obtenerPaciente(1)).resolves.toBe(encontrado);
        expect(Paciente.findByPk).toHaveBeenCalledWith(
            1,
            expect.objectContaining({
                include: [expect.objectContaining({ as: 'persona', attributes: ['nombre', 'apellido'] })]
            })
        );
    });

    it('lanza 404 si no existe', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValue(null);

        const error = await capturarError(obtenerPaciente(1));

        expect((error as AppError).statusCode).toBe(404);
        expect((error as AppError).message).toBe('Paciente no encontrado');
    });

    it('un familiar no puede ver un paciente al que no está vinculado (404, sin revelar que existe)', async () => {
        const error = await capturarError(obtenerPaciente(99, 500));

        expect(obtenerPacientesVinculados).toHaveBeenCalledWith(500);
        expect((error as AppError).statusCode).toBe(404);
        expect(Paciente.findByPk).not.toHaveBeenCalled();
    });

    it('un familiar sí ve a su paciente vinculado', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValue(paciente(1) as never);

        await expect(obtenerPaciente(1, 500)).resolves.toBeDefined();
    });

    it('una cuidadora no puede ver un paciente que no tiene asignado (404)', async () => {
        const error = await capturarError(obtenerPaciente(1, undefined, 600));

        expect(obtenerPacientesAsignados).toHaveBeenCalledWith(600);
        expect((error as AppError).statusCode).toBe(404);
        expect(Paciente.findByPk).not.toHaveBeenCalled();
    });

    it('una cuidadora sí ve a su paciente asignado', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValue(paciente(3) as never);

        await expect(obtenerPaciente(3, undefined, 600)).resolves.toBeDefined();
    });
});

describe('listarPacientes (sin paginar)', () => {
    it('sin restricciones lista todos ordenados por id', async () => {
        await listarPacientes();

        expect(Paciente.findAll).toHaveBeenCalledWith(
            expect.objectContaining({ where: {}, order: [['id', 'ASC']] })
        );
    });

    it('para un familiar limita a sus pacientes vinculados', async () => {
        await listarPacientes(500);

        const { where } = vi.mocked(Paciente.findAll).mock.calls[0][0] as unknown as Opciones;

        expect((where.id as Record<symbol, unknown>)[Op.in]).toEqual([1, 2]);
    });

    it('para una cuidadora limita a sus pacientes asignados', async () => {
        await listarPacientes(undefined, 600);

        const { where } = vi.mocked(Paciente.findAll).mock.calls[0][0] as unknown as Opciones;

        expect((where.id as Record<symbol, unknown>)[Op.in]).toEqual([3]);
    });
});

describe('listarPacientesPaginado', () => {
    it('devuelve { datos, paginacion } y calcula el offset', async () => {
        vi.mocked(Paciente.findAndCountAll).mockResolvedValue({ rows: [paciente(11)], count: 21 } as never);

        const resultado = await listarPacientesPaginado({ page: 3, limit: 10 });

        expect(opciones()).toMatchObject({ limit: 10, offset: 20, distinct: true });
        expect(resultado).toEqual({
            datos: [paciente(11)],
            paginacion: { pagina: 3, limite: 10, total: 21, totalPaginas: 3 }
        });
    });

    it('sin filtros no restringe ni exige coincidencia con la persona', async () => {
        await listarPacientesPaginado({ page: 1, limit: 10 });

        const { where, include } = opciones();

        expect(Reflect.ownKeys(where)).toHaveLength(0);
        expect(include[0]).toMatchObject({ as: 'persona', required: false, where: undefined });
        expect(include[0].attributes).toEqual(['nombre', 'apellido', 'dni']);
    });

    it('la búsqueda mira nombre, apellido y DNI de la persona y la hace obligatoria', async () => {
        await listarPacientesPaginado({ page: 1, limit: 10, search: 'pe' });

        const { include } = opciones();

        expect(include[0].required).toBe(true);
        expect(include[0].where?.[Op.or]).toEqual([
            { nombre: { [Op.iLike]: '%pe%' } },
            { apellido: { [Op.iLike]: '%pe%' } },
            { dni: { [Op.iLike]: '%pe%' } }
        ]);
    });

    it('filtra por obra social (parcial) y por estado', async () => {
        await listarPacientesPaginado({ page: 1, limit: 10, obra_social: 'osd', activo: false });

        const { where } = opciones();

        expect(where.obra_social).toEqual({ [Op.iLike]: '%osd%' });
        expect(where.activo).toBe(false);
    });

    it('un familiar solo recibe sus pacientes vinculados', async () => {
        await listarPacientesPaginado({ page: 1, limit: 10 }, 500);

        expect((opciones().where.id as Record<symbol, unknown>)[Op.in]).toEqual([1, 2]);
    });

    it('una cuidadora solo recibe sus pacientes asignados', async () => {
        await listarPacientesPaginado({ page: 1, limit: 10 }, undefined, 600);

        expect((opciones().where.id as Record<symbol, unknown>)[Op.in]).toEqual([3]);
    });

    it('ordena por campos de la persona usando la asociación', async () => {
        await listarPacientesPaginado({ page: 1, limit: 10, sortBy: 'apellido', order: 'DESC' });

        const [primero, desempate] = opciones().order;

        expect(primero[0]).toEqual({ model: Persona, as: 'persona' });
        expect(primero.slice(1)).toEqual(['apellido', 'DESC']);
        expect(desempate).toEqual(['id', 'ASC']);
    });

    it('ordena por campos propios del paciente', async () => {
        await listarPacientesPaginado({ page: 1, limit: 10, sortBy: 'creado_en', order: 'DESC' });

        expect(opciones().order).toEqual([['creado_en', 'DESC'], ['id', 'ASC']]);
    });

    it('ignora un campo de orden no permitido', async () => {
        await listarPacientesPaginado({ page: 1, limit: 10, sortBy: 'password; --' });

        expect(opciones().order).toEqual([['id', 'ASC'], ['id', 'ASC']]);
    });
});

describe('actualizarPaciente / eliminarPaciente', () => {
    it('actualiza los campos editables y devuelve el registro', async () => {
        const registro = crearRegistroFake(paciente(1));
        vi.mocked(Paciente.findByPk).mockResolvedValue(registro as never);

        const resultado = await actualizarPaciente(1, { direccion: 'Calle 2', obra_social: null, activo: false });

        expect(registro.update).toHaveBeenCalledWith({
            direccion: 'Calle 2',
            obra_social: null,
            observaciones: undefined,
            activo: false
        });
        expect(resultado).toBe(registro);
    });

    it('no permite cambiar la persona asociada', async () => {
        const registro = crearRegistroFake(paciente(1));
        vi.mocked(Paciente.findByPk).mockResolvedValue(registro as never);

        await actualizarPaciente(1, { persona_id: 999, direccion: 'X' } as never);

        expect(vi.mocked(registro.update).mock.calls[0][0]).not.toHaveProperty('persona_id');
    });

    it('actualizar lanza 404 si no existe', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValue(null);

        const error = await capturarError(actualizarPaciente(1, { direccion: 'X' }));

        expect((error as AppError).statusCode).toBe(404);
    });

    it('elimina el registro', async () => {
        const registro = crearRegistroFake(paciente(1));
        vi.mocked(Paciente.findByPk).mockResolvedValue(registro as never);

        await eliminarPaciente(1);

        expect(registro.destroy).toHaveBeenCalledTimes(1);
    });

    it('eliminar lanza 404 si no existe', async () => {
        vi.mocked(Paciente.findByPk).mockResolvedValue(null);

        const error = await capturarError(eliminarPaciente(1));

        expect((error as AppError).statusCode).toBe(404);
    });
});

describe('generarReportePacientes', () => {
    const conJson = (id: number, json: object) => ({ ...paciente(id), toJSON: () => json });

    it('trae todos los registros filtrados, respeta la restricción por rol y arma las filas', async () => {
        vi.mocked(Paciente.findAndCountAll).mockResolvedValue({
            rows: [
                conJson(1, {
                    id: 1,
                    direccion: 'Calle 1',
                    obra_social: 'OSDE',
                    activo: true,
                    persona: { nombre: 'Ana', apellido: 'Pérez', dni: '30111222' }
                }),
                conJson(2, { id: 2, direccion: null, obra_social: null, activo: false })
            ],
            count: 2
        } as never);

        const reporte = await generarReportePacientes({ search: 'a' }, 500);

        expect(opciones()).toMatchObject({ limit: 10000, offset: 0 });
        expect((opciones().where.id as Record<symbol, unknown>)[Op.in]).toEqual([1, 2]);
        expect(opciones().include[0].required).toBe(true);
        expect(reporte.titulo).toBe('Pacientes');
        expect(reporte.filas).toEqual([
            { id: 1, apellido: 'Pérez', nombre: 'Ana', dni: '30111222', direccion: 'Calle 1', obra_social: 'OSDE', activo: 'Sí' },
            { id: 2, apellido: '', nombre: '', dni: '', direccion: '', obra_social: '', activo: 'No' }
        ]);
    });
});
