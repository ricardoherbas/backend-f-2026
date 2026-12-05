import { Op } from 'sequelize';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Medicamento } from '../../models';
import {
    actualizarMedicamento,
    crearMedicamento,
    eliminarMedicamento,
    generarReporteMedicamentos,
    listarMedicamentos,
    listarMedicamentosPaginado,
    obtenerMedicamento
} from '../../services/medicamentos.service';
import { AppError } from '../../utils/app-error';
import { LIMITE_REPORTE } from '../../utils/consulta';
import { capturarError, crearRegistroFake } from '../helpers/modelos.mock';

vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});

const fila = (id: number, nombre = 'Ibuprofeno') => ({
    id,
    nombre,
    presentacion: 'Comprimidos',
    cantidad: 30
});

/** Opciones con las que el service llamó a findAndCountAll. */
const opcionesDeConsulta = () => vi.mocked(Medicamento.findAndCountAll).mock.calls[0][0] as {
    where: Record<symbol | string, unknown>;
    limit: number;
    offset: number;
    order: unknown;
};

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(Medicamento.findAndCountAll).mockResolvedValue({ rows: [], count: 0 } as never);
});

describe('crearMedicamento / obtenerMedicamento / listarMedicamentos', () => {
    it('crea con nombre, presentación y cantidad', async () => {
        vi.mocked(Medicamento.create).mockResolvedValue(fila(1) as never);

        await crearMedicamento({ nombre: 'Ibuprofeno', presentacion: 'Comprimidos', cantidad: 30 });

        expect(Medicamento.create).toHaveBeenCalledWith({
            nombre: 'Ibuprofeno',
            presentacion: 'Comprimidos',
            cantidad: 30
        });
    });

    it('obtiene un medicamento por id', async () => {
        const medicamento = fila(1);
        vi.mocked(Medicamento.findByPk).mockResolvedValue(medicamento as never);

        await expect(obtenerMedicamento(1)).resolves.toBe(medicamento);
    });

    it('lanza 404 si no existe', async () => {
        vi.mocked(Medicamento.findByPk).mockResolvedValue(null);

        const error = await capturarError(obtenerMedicamento(1));

        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).statusCode).toBe(404);
        expect((error as AppError).message).toBe('Medicamento no encontrado');
    });

    it('lista todo el catálogo ordenado por id', async () => {
        vi.mocked(Medicamento.findAll).mockResolvedValue([fila(1)] as never);

        await listarMedicamentos();

        expect(Medicamento.findAll).toHaveBeenCalledWith({ order: [['id', 'ASC']] });
    });
});

describe('listarMedicamentosPaginado', () => {
    it('calcula offset, límite y devuelve el formato { datos, paginacion }', async () => {
        vi.mocked(Medicamento.findAndCountAll).mockResolvedValue({ rows: [fila(11)], count: 21 } as never);

        const resultado = await listarMedicamentosPaginado({ page: 3, limit: 10 });

        expect(opcionesDeConsulta()).toMatchObject({ limit: 10, offset: 20 });
        expect(resultado).toEqual({
            datos: [fila(11)],
            paginacion: { pagina: 3, limite: 10, total: 21, totalPaginas: 3 }
        });
    });

    it('sin filtros no arma condiciones y ordena por id ascendente', async () => {
        await listarMedicamentosPaginado({ page: 1, limit: 10 });

        const { where, order } = opcionesDeConsulta();

        expect(Reflect.ownKeys(where)).toHaveLength(0);
        expect(order).toEqual([['id', 'ASC'], ['id', 'ASC']]);
    });

    it('filtra por cantidad exacta', async () => {
        await listarMedicamentosPaginado({ page: 1, limit: 10, cantidad: 30 });

        expect(opcionesDeConsulta().where.cantidad).toBe(30);
    });

    it('la búsqueda mira nombre y presentación sin distinguir mayúsculas', async () => {
        await listarMedicamentosPaginado({ page: 1, limit: 10, search: 'ibu' });

        expect(opcionesDeConsulta().where[Op.or]).toEqual([
            { nombre: { [Op.iLike]: '%ibu%' } },
            { presentacion: { [Op.iLike]: '%ibu%' } }
        ]);
    });

    it('ordena por un campo permitido y dirección descendente', async () => {
        await listarMedicamentosPaginado({ page: 1, limit: 10, sortBy: 'nombre', order: 'DESC' });

        expect(opcionesDeConsulta().order).toEqual([['nombre', 'DESC'], ['id', 'ASC']]);
    });

    it('ignora un campo de orden no permitido (evita ordenar por columnas arbitrarias)', async () => {
        await listarMedicamentosPaginado({ page: 1, limit: 10, sortBy: 'password; DROP TABLE' });

        expect(opcionesDeConsulta().order).toEqual([['id', 'ASC'], ['id', 'ASC']]);
    });

    it('con cero resultados devuelve cero páginas', async () => {
        const resultado = await listarMedicamentosPaginado({ page: 1, limit: 10 });

        expect(resultado.paginacion.totalPaginas).toBe(0);
    });
});

describe('actualizarMedicamento / eliminarMedicamento', () => {
    it('actualiza con los datos recibidos y devuelve el registro', async () => {
        const registro = crearRegistroFake(fila(1));
        vi.mocked(Medicamento.findByPk).mockResolvedValue(registro as never);

        const resultado = await actualizarMedicamento(1, { cantidad: 60 });

        expect(registro.update).toHaveBeenCalledWith({ cantidad: 60 });
        expect(resultado).toBe(registro);
    });

    it('actualizar lanza 404 si no existe', async () => {
        vi.mocked(Medicamento.findByPk).mockResolvedValue(null);

        const error = await capturarError(actualizarMedicamento(1, { cantidad: 60 }));

        expect((error as AppError).statusCode).toBe(404);
    });

    it('elimina el registro', async () => {
        const registro = crearRegistroFake(fila(1));
        vi.mocked(Medicamento.findByPk).mockResolvedValue(registro as never);

        await eliminarMedicamento(1);

        expect(registro.destroy).toHaveBeenCalledTimes(1);
    });

    it('eliminar lanza 404 si no existe', async () => {
        vi.mocked(Medicamento.findByPk).mockResolvedValue(null);

        const error = await capturarError(eliminarMedicamento(1));

        expect((error as AppError).statusCode).toBe(404);
    });
});

describe('generarReporteMedicamentos', () => {
    it('trae todos los registros filtrados (sin paginar) y arma las filas', async () => {
        vi.mocked(Medicamento.findAndCountAll).mockResolvedValue({
            rows: [fila(1), fila(2, 'Paracetamol')],
            count: 2
        } as never);

        const reporte = await generarReporteMedicamentos({ search: 'a' });

        expect(opcionesDeConsulta()).toMatchObject({ limit: LIMITE_REPORTE, offset: 0 });
        expect(opcionesDeConsulta().where[Op.or]).toBeDefined();
        expect(reporte.titulo).toBe('Medicamentos');
        expect(reporte.columnas.map((c) => c.encabezado)).toEqual(['ID', 'Nombre', 'Presentación', 'Cantidad']);
        expect(reporte.filas).toEqual([
            { id: 1, nombre: 'Ibuprofeno', presentacion: 'Comprimidos', cantidad: 30 },
            { id: 2, nombre: 'Paracetamol', presentacion: 'Comprimidos', cantidad: 30 }
        ]);
    });
});
