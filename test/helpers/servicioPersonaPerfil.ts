import { Op } from 'sequelize';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { Persona } from '../../models';
import { AppError } from '../../utils/app-error';
import { capturarError, crearRegistroFake } from './modelos.mock';

/**
 * Batería de tests unitarios para los services "perfil de persona" (familiar y cuidadora):
 * misma lógica (alta, búsqueda, paginación, edición de persona asociada, reporte).
 * El archivo que la usa debe mockear `models` (con crearModelosMock).
 */
interface Config {
    etiqueta: string;
    /** Modelo mockeado (Familiar o Cuidadora). */
    modelo: Record<'findOne' | 'findByPk' | 'findAll' | 'findAndCountAll' | 'create', Mock>;
    servicio: {
        crear: (datos: { persona_id: number }) => Promise<unknown>;
        obtener: (id: number) => Promise<unknown>;
        listar: () => Promise<unknown>;
        listarPaginado: (filtros: { page: number; limit: number; search?: string; sortBy?: string; order?: 'ASC' | 'DESC' }) => Promise<{
            datos: unknown[];
            paginacion: { pagina: number; limite: number; total: number; totalPaginas: number };
        }>;
        actualizar: (id: number, datos: { persona_id: number }) => Promise<unknown>;
        eliminar: (id: number) => Promise<void>;
        generarReporte: (filtros: { search?: string }) => Promise<{
            titulo: string;
            columnas: Array<{ encabezado: string }>;
            filas: Array<Record<string, unknown>>;
        }>;
    };
    mensajes: { noEncontrado: string; yaEs: string; yaEsOtro: string };
    tituloReporte: string;
}

type Opciones = {
    where?: Record<symbol, unknown>;
    include: Array<{ as: string; required: boolean; where: Record<symbol, unknown> | undefined; attributes: string[] }>;
    order: Array<Array<unknown>>;
    limit: number;
    offset: number;
    distinct: boolean;
};

const ATRIBUTOS = ['id', 'nombre', 'apellido', 'dni', 'fecha_nacimiento', 'telefono'];

export const describirServicioPersonaPerfil = ({ etiqueta, modelo, servicio, mensajes, tituloReporte }: Config) => {
    const opciones = () => modelo.findAndCountAll.mock.calls[0][0] as Opciones;

    beforeEach(() => {
        vi.resetAllMocks();
        modelo.findAndCountAll.mockResolvedValue({ rows: [], count: 0 });
    });

    describe(`crear ${etiqueta}`, () => {
        it('lanza 404 si la persona no existe', async () => {
            vi.mocked(Persona.findByPk).mockResolvedValue(null);

            const error = await capturarError(servicio.crear({ persona_id: 5 }));

            expect(error).toBeInstanceOf(AppError);
            expect((error as AppError).statusCode).toBe(404);
            expect((error as AppError).message).toBe('La persona no existe');
        });

        it('lanza 409 si la persona ya tiene ese perfil', async () => {
            vi.mocked(Persona.findByPk).mockResolvedValue({ id: 5 } as never);
            modelo.findOne.mockResolvedValue({ id: 1 });

            const error = await capturarError(servicio.crear({ persona_id: 5 }));

            expect((error as AppError).statusCode).toBe(409);
            expect((error as AppError).message).toBe(mensajes.yaEs);
            expect(modelo.create).not.toHaveBeenCalled();
        });

        it('crea el perfil con el persona_id', async () => {
            vi.mocked(Persona.findByPk).mockResolvedValue({ id: 5 } as never);
            modelo.findOne.mockResolvedValue(null);

            await servicio.crear({ persona_id: 5 });

            expect(modelo.findOne).toHaveBeenCalledWith({ where: { persona_id: 5 } });
            expect(modelo.create).toHaveBeenCalledWith({ persona_id: 5 });
        });
    });

    describe(`obtener y listar ${etiqueta}`, () => {
        it('obtiene el perfil incluyendo los datos de la persona', async () => {
            const encontrado = { id: 1 };
            modelo.findByPk.mockResolvedValue(encontrado);

            await expect(servicio.obtener(1)).resolves.toBe(encontrado);
            expect(modelo.findByPk).toHaveBeenCalledWith(
                1,
                expect.objectContaining({
                    include: [expect.objectContaining({ as: 'persona', attributes: ATRIBUTOS })]
                })
            );
        });

        it('lanza 404 si no existe', async () => {
            modelo.findByPk.mockResolvedValue(null);

            const error = await capturarError(servicio.obtener(1));

            expect((error as AppError).statusCode).toBe(404);
            expect((error as AppError).message).toBe(mensajes.noEncontrado);
        });

        it('lista todo con la persona, ordenado por id', async () => {
            modelo.findAll.mockResolvedValue([]);

            await servicio.listar();

            expect(modelo.findAll).toHaveBeenCalledWith(
                expect.objectContaining({
                    order: [['id', 'ASC']],
                    include: [expect.objectContaining({ as: 'persona', attributes: ATRIBUTOS })]
                })
            );
        });
    });

    describe(`listado paginado de ${etiqueta}`, () => {
        it('devuelve { datos, paginacion } y calcula el offset', async () => {
            modelo.findAndCountAll.mockResolvedValue({ rows: [{ id: 11 }], count: 21 });

            const resultado = await servicio.listarPaginado({ page: 3, limit: 10 });

            expect(opciones()).toMatchObject({ limit: 10, offset: 20, distinct: true });
            expect(resultado).toEqual({
                datos: [{ id: 11 }],
                paginacion: { pagina: 3, limite: 10, total: 21, totalPaginas: 3 }
            });
        });

        it('sin búsqueda no exige coincidencia con la persona', async () => {
            await servicio.listarPaginado({ page: 1, limit: 10 });

            expect(opciones().include[0]).toMatchObject({ as: 'persona', required: false, where: undefined });
        });

        it('la búsqueda mira nombre, apellido, DNI y teléfono', async () => {
            await servicio.listarPaginado({ page: 1, limit: 10, search: 'ana' });

            const { include } = opciones();

            expect(include[0].required).toBe(true);
            expect(include[0].where?.[Op.or]).toEqual([
                { nombre: { [Op.iLike]: '%ana%' } },
                { apellido: { [Op.iLike]: '%ana%' } },
                { dni: { [Op.iLike]: '%ana%' } },
                { telefono: { [Op.iLike]: '%ana%' } }
            ]);
        });

        it.each(['nombre', 'apellido', 'dni'])('ordena por %s usando la asociación persona', async (campo) => {
            await servicio.listarPaginado({ page: 1, limit: 10, sortBy: campo, order: 'DESC' });

            const [primero, desempate] = opciones().order;

            expect((primero[0] as { as: string }).as).toBe('persona');
            expect(primero.slice(1)).toEqual([campo, 'DESC']);
            expect(desempate).toEqual(['id', 'ASC']);
        });

        it('ignora un campo de orden no permitido', async () => {
            await servicio.listarPaginado({ page: 1, limit: 10, sortBy: 'telefono' });

            expect(opciones().order).toEqual([['id', 'ASC'], ['id', 'ASC']]);
        });
    });

    describe(`actualizar y eliminar ${etiqueta}`, () => {
        it('lanza 404 si el perfil no existe', async () => {
            modelo.findByPk.mockResolvedValue(null);

            const error = await capturarError(servicio.actualizar(1, { persona_id: 5 }));

            expect((error as AppError).message).toBe(mensajes.noEncontrado);
            expect((error as AppError).statusCode).toBe(404);
        });

        it('lanza 404 si la persona nueva no existe', async () => {
            modelo.findByPk.mockResolvedValue(crearRegistroFake({ id: 1 }));
            vi.mocked(Persona.findByPk).mockResolvedValue(null);

            const error = await capturarError(servicio.actualizar(1, { persona_id: 5 }));

            expect((error as AppError).message).toBe('La persona no existe');
        });

        it('lanza 409 si la persona ya es otro perfil', async () => {
            const registro = crearRegistroFake({ id: 1 });
            modelo.findByPk.mockResolvedValue(registro);
            vi.mocked(Persona.findByPk).mockResolvedValue({ id: 5 } as never);
            modelo.findOne.mockResolvedValue({ id: 2 });

            const error = await capturarError(servicio.actualizar(1, { persona_id: 5 }));

            expect((error as AppError).statusCode).toBe(409);
            expect((error as AppError).message).toBe(mensajes.yaEsOtro);
            expect(registro.update).not.toHaveBeenCalled();
        });

        it('excluye al propio perfil al buscar duplicados, actualiza y devuelve el registro con su persona', async () => {
            const registro = crearRegistroFake({ id: 1 });
            const final = { id: 1, persona: { id: 5 } };
            modelo.findByPk.mockResolvedValueOnce(registro).mockResolvedValueOnce(final);
            vi.mocked(Persona.findByPk).mockResolvedValue({ id: 5 } as never);
            modelo.findOne.mockResolvedValue(null);

            const resultado = await servicio.actualizar(1, { persona_id: 5 });

            const consulta = modelo.findOne.mock.calls[0][0] as { where: { persona_id: number; id: Record<symbol, number> } };

            expect(consulta.where.persona_id).toBe(5);
            expect(consulta.where.id[Op.ne]).toBe(1);
            expect(registro.update).toHaveBeenCalledWith({ persona_id: 5 });
            expect(resultado).toBe(final);
        });

        it('elimina el perfil', async () => {
            const registro = crearRegistroFake({ id: 1 });
            modelo.findByPk.mockResolvedValue(registro);

            await servicio.eliminar(1);

            expect(registro.destroy).toHaveBeenCalledTimes(1);
        });

        it('eliminar lanza 404 si no existe', async () => {
            modelo.findByPk.mockResolvedValue(null);

            const error = await capturarError(servicio.eliminar(1));

            expect((error as AppError).statusCode).toBe(404);
        });
    });

    describe(`reporte de ${etiqueta}`, () => {
        it('trae todos los registros filtrados y arma las filas con valores vacíos por defecto', async () => {
            const conJson = (json: object) => ({ toJSON: () => json });
            modelo.findAndCountAll.mockResolvedValue({
                rows: [
                    conJson({
                        id: 1,
                        persona: {
                            nombre: 'Ana',
                            apellido: 'Pérez',
                            dni: '30111222',
                            fecha_nacimiento: '1990-05-10',
                            telefono: '2914000000'
                        }
                    }),
                    conJson({ id: 2 })
                ],
                count: 2
            });

            const reporte = await servicio.generarReporte({ search: 'a' });

            expect(opciones()).toMatchObject({ limit: 10000, offset: 0 });
            expect(opciones().include[0].required).toBe(true);
            expect(reporte.titulo).toBe(tituloReporte);
            expect(reporte.columnas.map((c) => c.encabezado)).toEqual([
                'ID',
                'Apellido',
                'Nombre',
                'DNI',
                'Fecha de nacimiento',
                'Teléfono'
            ]);
            expect(reporte.filas).toEqual([
                {
                    id: 1,
                    apellido: 'Pérez',
                    nombre: 'Ana',
                    dni: '30111222',
                    fecha_nacimiento: '1990-05-10',
                    telefono: '2914000000'
                },
                { id: 2, apellido: '', nombre: '', dni: '', fecha_nacimiento: '', telefono: '' }
            ]);
        });
    });
};
