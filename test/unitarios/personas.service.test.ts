import { UniqueConstraintError } from 'sequelize';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Persona } from '../../models';
import { actualizarPersona, crearPersona } from '../../services/personas.service';
import { AppError } from '../../utils/app-error';
import { capturarError, crearRegistroFake } from '../helpers/modelos.mock';

// Tests unitarios de la capa de servicios: sin base de datos, con los modelos mockeados.
vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});

const datos = { nombre: 'Ana', apellido: 'Pérez', dni: '30111222' };

beforeEach(() => {
    vi.resetAllMocks();
});

describe('crearPersona', () => {
    it('crea la persona y deja fecha de nacimiento y teléfono en null si no se envían', async () => {
        const creada = { id: 1, ...datos };
        vi.mocked(Persona.findOne).mockResolvedValue(null);
        vi.mocked(Persona.create).mockResolvedValue(creada as never);

        const resultado = await crearPersona(datos);

        expect(Persona.create).toHaveBeenCalledWith({
            ...datos,
            fecha_nacimiento: null,
            telefono: null
        });
        expect(resultado).toBe(creada);
    });

    it('conserva fecha de nacimiento y teléfono cuando se envían', async () => {
        vi.mocked(Persona.findOne).mockResolvedValue(null);
        const fecha = new Date('1990-05-10');

        await crearPersona({ ...datos, fecha_nacimiento: fecha, telefono: '2914000000' });

        expect(Persona.create).toHaveBeenCalledWith({
            ...datos,
            fecha_nacimiento: fecha,
            telefono: '2914000000'
        });
    });

    it('busca duplicados por DNI antes de crear', async () => {
        vi.mocked(Persona.findOne).mockResolvedValue(null);

        await crearPersona(datos);

        expect(Persona.findOne).toHaveBeenCalledWith({ where: { dni: datos.dni } });
    });

    it('rechaza con 409 un DNI ya registrado y no crea nada', async () => {
        vi.mocked(Persona.findOne).mockResolvedValue({ id: 9 } as never);

        const error = await capturarError(crearPersona(datos));

        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).statusCode).toBe(409);
        expect((error as AppError).message).toBe('El DNI ya está registrado');
        expect(Persona.create).not.toHaveBeenCalled();
    });

    it('convierte una violación de unicidad de la base (carrera) en 409', async () => {
        vi.mocked(Persona.findOne).mockResolvedValue(null);
        vi.mocked(Persona.create).mockRejectedValue(new UniqueConstraintError({}));

        const error = await capturarError(crearPersona(datos));

        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).statusCode).toBe(409);
    });

    it('propaga cualquier otro error de la base', async () => {
        vi.mocked(Persona.findOne).mockResolvedValue(null);
        const fallo = new Error('Conexión perdida');
        vi.mocked(Persona.create).mockRejectedValue(fallo);

        await expect(crearPersona(datos)).rejects.toBe(fallo);
    });
});

describe('actualizarPersona', () => {
    const persona = () => crearRegistroFake({ id: 5, ...datos });

    it('lanza 404 si la persona no existe', async () => {
        vi.mocked(Persona.findByPk).mockResolvedValue(null);

        const error = await capturarError(actualizarPersona(5, datos));

        expect((error as AppError).statusCode).toBe(404);
        expect((error as AppError).message).toBe('Persona no encontrada');
    });

    it('rechaza con 409 un DNI que pertenece a otra persona', async () => {
        const existente = persona();
        vi.mocked(Persona.findByPk).mockResolvedValue(existente as never);
        vi.mocked(Persona.findOne).mockResolvedValue({ id: 77 } as never);

        const error = await capturarError(actualizarPersona(5, datos));

        expect((error as AppError).statusCode).toBe(409);
        expect(existente.update).not.toHaveBeenCalled();
    });

    it('permite conservar el propio DNI', async () => {
        const existente = persona();
        vi.mocked(Persona.findByPk).mockResolvedValue(existente as never);
        vi.mocked(Persona.findOne).mockResolvedValue({ id: 5 } as never);

        await expect(actualizarPersona(5, datos)).resolves.toBe(existente);
    });

    it('actualiza todos los campos y deja null los opcionales ausentes', async () => {
        const existente = persona();
        vi.mocked(Persona.findByPk).mockResolvedValue(existente as never);
        vi.mocked(Persona.findOne).mockResolvedValue(null);

        const resultado = await actualizarPersona(5, { ...datos, nombre: 'Ana María' });

        expect(existente.update).toHaveBeenCalledWith({
            nombre: 'Ana María',
            apellido: 'Pérez',
            dni: '30111222',
            fecha_nacimiento: null,
            telefono: null
        });
        expect(resultado).toBe(existente);
    });

    it('convierte una violación de unicidad en 409', async () => {
        const existente = persona();
        existente.update.mockRejectedValue(new UniqueConstraintError({}));
        vi.mocked(Persona.findByPk).mockResolvedValue(existente as never);
        vi.mocked(Persona.findOne).mockResolvedValue(null);

        const error = await capturarError(actualizarPersona(5, datos));

        expect((error as AppError).statusCode).toBe(409);
    });

    it('propaga cualquier otro error', async () => {
        const existente = persona();
        const fallo = new Error('Conexión perdida');
        existente.update.mockRejectedValue(fallo);
        vi.mocked(Persona.findByPk).mockResolvedValue(existente as never);
        vi.mocked(Persona.findOne).mockResolvedValue(null);

        await expect(actualizarPersona(5, datos)).rejects.toBe(fallo);
    });
});
