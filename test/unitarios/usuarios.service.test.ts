import { beforeEach, describe, expect, it, vi } from 'vitest';
import bcrypt from 'bcryptjs';

import { sequelize } from '../../config/conexion-bd';
import {
    Administrador,
    Asignacion,
    Cuidadora,
    Familiar,
    Persona,
    Secretaria,
    Usuario,
    VinculoFamiliar
} from '../../models';
import {
    activarUsuario,
    actualizarUsuario,
    crearUsuario,
    desactivarUsuario,
    listarUsuarios,
    obtenerUsuario
} from '../../services/usuarios.service';
import { AppError } from '../../utils/app-error';
import { capturarError, crearUsuarioFake } from '../helpers/modelos.mock';

// Tests unitarios de la capa de servicios: sin base de datos, con los modelos mockeados.
vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});

vi.mock('../../config/conexion-bd', async () => {
    const { crearConexionBdMock } = await import('../helpers/modelos.mock');
    return crearConexionBdMock();
});

vi.mock('bcryptjs', () => ({
    default: { hash: vi.fn(), compare: vi.fn() }
}));

const transaccion = { id: 'transaccion-fake' };

const datosAlta = {
    nombre: 'Ana',
    apellido: 'Pérez',
    dni: '30111222',
    email: 'ana@mail.com',
    password: 'password123',
    rol: 'cuidadora' as const
};

beforeEach(() => {
    vi.resetAllMocks();

    // resetAllMocks borra las implementaciones: se vuelven a definir las comunes.
    vi.mocked(sequelize.transaction).mockImplementation(
        (async (callback: (t: unknown) => unknown) => callback(transaccion)) as never
    );
    vi.mocked(bcrypt.hash).mockResolvedValue('hash-fake' as never);
});

describe('crearUsuario', () => {
    beforeEach(() => {
        vi.mocked(Usuario.findOne).mockResolvedValue(null);
        vi.mocked(Persona.findOne).mockResolvedValue(null);
        vi.mocked(Persona.create).mockResolvedValue({ id: 10 } as never);
        vi.mocked(Usuario.create).mockResolvedValue({
            id: 20,
            persona_id: 10,
            email: datosAlta.email,
            password_hash: 'hash-fake',
            rol: datosAlta.rol,
            activo: true
        } as never);
    });

    it('crea la persona, el usuario y el perfil, y no devuelve el hash de la contraseña', async () => {
        const resultado = await crearUsuario(datosAlta);

        expect(resultado).toEqual({
            id: 20,
            persona_id: 10,
            email: 'ana@mail.com',
            rol: 'cuidadora',
            activo: true
        });
        expect(resultado).not.toHaveProperty('password_hash');
    });

    it('guarda la contraseña hasheada y nunca en texto plano', async () => {
        await crearUsuario(datosAlta);

        expect(bcrypt.hash).toHaveBeenCalledWith('password123', 10);
        expect(Usuario.create).toHaveBeenCalledWith(
            expect.objectContaining({
                persona_id: 10,
                password_hash: 'hash-fake',
                activo: true
            }),
            { transaction: transaccion }
        );
        expect(vi.mocked(Usuario.create).mock.calls[0][0]).not.toHaveProperty('password');
    });

    it('guarda fecha de nacimiento y teléfono como null cuando no se envían', async () => {
        await crearUsuario(datosAlta);

        expect(Persona.create).toHaveBeenCalledWith(
            expect.objectContaining({ fecha_nacimiento: null, telefono: null }),
            { transaction: transaccion }
        );
    });

    it.each([
        ['administrador', Administrador],
        ['secretaria', Secretaria],
        ['cuidadora', Cuidadora],
        ['familiar', Familiar]
    ] as const)('crea el perfil correcto para el rol %s', async (rol, modeloPerfil) => {
        await crearUsuario({ ...datosAlta, rol });

        expect(modeloPerfil.create).toHaveBeenCalledWith(
            { persona_id: 10 },
            { transaction: transaccion }
        );
    });

    it('rechaza con 409 si el email ya está registrado y no crea nada', async () => {
        vi.mocked(Usuario.findOne).mockResolvedValue({ id: 99 } as never);

        const error = await capturarError(crearUsuario(datosAlta));

        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).statusCode).toBe(409);
        expect((error as AppError).message).toBe('El email ya está registrado');
        expect(Persona.create).not.toHaveBeenCalled();
        expect(bcrypt.hash).not.toHaveBeenCalled();
    });

    it('rechaza con 409 si el DNI ya está registrado y no crea nada', async () => {
        vi.mocked(Persona.findOne).mockResolvedValue({ id: 3 } as never);

        const error = await capturarError(crearUsuario(datosAlta));

        expect((error as AppError).statusCode).toBe(409);
        expect((error as AppError).message).toBe('El DNI ya está registrado');
        expect(Persona.create).not.toHaveBeenCalled();
        expect(Usuario.create).not.toHaveBeenCalled();
    });
});

describe('listarUsuarios', () => {
    it('sin rol lista todos, excluye el hash e incluye a la persona', async () => {
        vi.mocked(Usuario.findAll).mockResolvedValue([] as never);

        await listarUsuarios();

        const opciones = vi.mocked(Usuario.findAll).mock.calls[0][0];

        expect(opciones).not.toHaveProperty('where');
        expect(opciones).toMatchObject({
            attributes: { exclude: ['password_hash'] },
            order: [['id', 'ASC']]
        });
    });

    it('con rol filtra por ese rol', async () => {
        vi.mocked(Usuario.findAll).mockResolvedValue([] as never);

        await listarUsuarios('cuidadora');

        expect(Usuario.findAll).toHaveBeenCalledWith(
            expect.objectContaining({ where: { rol: 'cuidadora' } })
        );
    });
});

describe('obtenerUsuario', () => {
    it('devuelve el usuario encontrado', async () => {
        const usuario = { id: 5, email: 'x@mail.com' };
        vi.mocked(Usuario.findByPk).mockResolvedValue(usuario as never);

        await expect(obtenerUsuario(5)).resolves.toBe(usuario);
    });

    it('lanza 404 si no existe', async () => {
        vi.mocked(Usuario.findByPk).mockResolvedValue(null);

        const error = await capturarError(obtenerUsuario(5));

        expect((error as AppError).statusCode).toBe(404);
        expect((error as AppError).message).toBe('Usuario no encontrado');
    });
});

describe('actualizarUsuario', () => {
    const armar = (rolActual = 'cuidadora') => {
        const usuario = crearUsuarioFake({ id: 1, persona_id: 10, rol: rolActual });
        const persona = { id: 10, update: vi.fn() };
        const usuarioActualizado = { id: 1, email: 'nuevo@mail.com' };

        vi.mocked(Usuario.findByPk)
            .mockResolvedValueOnce(usuario as never)
            .mockResolvedValueOnce(usuarioActualizado as never);
        vi.mocked(Persona.findByPk).mockResolvedValue(persona as never);
        vi.mocked(Usuario.findOne).mockResolvedValue(null);
        vi.mocked(Persona.findOne).mockResolvedValue(null);

        return { usuario, persona, usuarioActualizado };
    };

    it('lanza 404 si el usuario no existe', async () => {
        vi.mocked(Usuario.findByPk).mockResolvedValue(null);

        const error = await capturarError(actualizarUsuario(1, { nombre: 'Ana' }));

        expect((error as AppError).statusCode).toBe(404);
    });

    it('lanza 404 si la persona asociada no existe', async () => {
        vi.mocked(Usuario.findByPk).mockResolvedValue(crearUsuarioFake({ id: 1 }) as never);
        vi.mocked(Persona.findByPk).mockResolvedValue(null);

        const error = await capturarError(actualizarUsuario(1, { nombre: 'Ana' }));

        expect((error as AppError).statusCode).toBe(404);
        expect((error as AppError).message).toBe('Persona asociada al usuario no encontrada');
    });

    it('rechaza con 409 un email que pertenece a otro usuario', async () => {
        const { persona } = armar();
        vi.mocked(Usuario.findOne).mockResolvedValue({ id: 77 } as never);

        const error = await capturarError(actualizarUsuario(1, { email: 'ocupado@mail.com' }));

        expect((error as AppError).statusCode).toBe(409);
        expect((error as AppError).message).toBe('El email ya está registrado');
        expect(persona.update).not.toHaveBeenCalled();
    });

    it('permite conservar el email propio', async () => {
        const { usuario } = armar();
        vi.mocked(Usuario.findOne).mockResolvedValue({ id: 1 } as never);

        await expect(
            actualizarUsuario(1, { email: 'cuidadora@mail.com' })
        ).resolves.toBeDefined();
        expect(usuario.update).toHaveBeenCalledWith(
            { email: 'cuidadora@mail.com' },
            { transaction: transaccion }
        );
    });

    it('rechaza con 409 un DNI que pertenece a otra persona', async () => {
        armar();
        vi.mocked(Persona.findOne).mockResolvedValue({ id: 55 } as never);

        const error = await capturarError(actualizarUsuario(1, { dni: '99999999' }));

        expect((error as AppError).statusCode).toBe(409);
        expect((error as AppError).message).toBe('El DNI ya está registrado');
    });

    it('actualiza solo los campos enviados', async () => {
        const { persona, usuario, usuarioActualizado } = armar();

        const resultado = await actualizarUsuario(1, { nombre: 'Ana María' });

        expect(persona.update).toHaveBeenCalledWith(
            { nombre: 'Ana María' },
            { transaction: transaccion }
        );
        expect(usuario.update).not.toHaveBeenCalled();
        expect(resultado).toBe(usuarioActualizado);
    });

    it('hashea la contraseña nueva y no guarda el texto plano', async () => {
        const { usuario } = armar();

        await actualizarUsuario(1, { password: 'nuevaClave123' });

        expect(bcrypt.hash).toHaveBeenCalledWith('nuevaClave123', 10);
        expect(usuario.update).toHaveBeenCalledWith(
            { password_hash: 'hash-fake' },
            { transaction: transaccion }
        );
    });

    it('no toca los perfiles si el rol no cambia', async () => {
        armar('cuidadora');

        await actualizarUsuario(1, { rol: 'cuidadora' });

        expect(Secretaria.create).not.toHaveBeenCalled();
        expect(Cuidadora.findOne).not.toHaveBeenCalled();
    });

    it('al cambiar de rol crea el perfil nuevo y elimina el anterior', async () => {
        const { usuario } = armar('cuidadora');
        const perfilAnterior = { id: 5, destroy: vi.fn() };
        vi.mocked(Cuidadora.findOne).mockResolvedValue(perfilAnterior as never);
        vi.mocked(Asignacion.count).mockResolvedValue(0);

        await actualizarUsuario(1, { rol: 'secretaria' });

        expect(Secretaria.create).toHaveBeenCalledWith(
            { persona_id: 10 },
            { transaction: transaccion }
        );
        expect(perfilAnterior.destroy).toHaveBeenCalledWith({ transaction: transaccion });
        expect(usuario.update).toHaveBeenCalledWith(
            { rol: 'secretaria' },
            { transaction: transaccion }
        );
    });

    it('no deja cambiar el rol de una cuidadora con asignaciones (409)', async () => {
        const { usuario } = armar('cuidadora');
        const perfilAnterior = { id: 5, destroy: vi.fn() };
        vi.mocked(Cuidadora.findOne).mockResolvedValue(perfilAnterior as never);
        vi.mocked(Asignacion.count).mockResolvedValue(2);

        const error = await capturarError(actualizarUsuario(1, { rol: 'secretaria' }));

        expect((error as AppError).statusCode).toBe(409);
        expect((error as AppError).message).toContain('asignaciones');
        expect(perfilAnterior.destroy).not.toHaveBeenCalled();
        expect(usuario.update).not.toHaveBeenCalled();
    });

    it('no deja cambiar el rol de un familiar con vínculos (409)', async () => {
        armar('familiar');
        const perfilAnterior = { id: 7, destroy: vi.fn() };
        vi.mocked(Familiar.findOne).mockResolvedValue(perfilAnterior as never);
        vi.mocked(VinculoFamiliar.count).mockResolvedValue(1);

        const error = await capturarError(actualizarUsuario(1, { rol: 'cuidadora' }));

        expect((error as AppError).statusCode).toBe(409);
        expect((error as AppError).message).toContain('vínculos');
        expect(perfilAnterior.destroy).not.toHaveBeenCalled();
    });
});

describe('desactivarUsuario', () => {
    it('no permite desactivar la propia cuenta (409)', async () => {
        const error = await capturarError(desactivarUsuario(1, 1));

        expect((error as AppError).statusCode).toBe(409);
        expect(Usuario.findByPk).not.toHaveBeenCalled();
    });

    it('lanza 404 si el usuario no existe', async () => {
        vi.mocked(Usuario.findByPk).mockResolvedValue(null);

        const error = await capturarError(desactivarUsuario(2, 1));

        expect((error as AppError).statusCode).toBe(404);
    });

    it('lanza 409 si ya estaba desactivado', async () => {
        vi.mocked(Usuario.findByPk).mockResolvedValue(
            crearUsuarioFake({ activo: false }) as never
        );

        const error = await capturarError(desactivarUsuario(2, 1));

        expect((error as AppError).statusCode).toBe(409);
        expect((error as AppError).message).toBe('El usuario ya está desactivado');
    });

    it('desactiva la cuenta y devuelve su estado', async () => {
        const usuario = crearUsuarioFake({ id: 2, activo: true });
        vi.mocked(Usuario.findByPk).mockResolvedValue(usuario as never);

        const resultado = await desactivarUsuario(2, 1);

        expect(usuario.update).toHaveBeenCalledWith({ activo: false });
        expect(resultado).toEqual({
            id: 2,
            email: 'cuidadora@mail.com',
            rol: 'cuidadora',
            activo: false
        });
    });
});

describe('activarUsuario', () => {
    it('lanza 404 si el usuario no existe', async () => {
        vi.mocked(Usuario.findByPk).mockResolvedValue(null);

        const error = await capturarError(activarUsuario(2));

        expect((error as AppError).statusCode).toBe(404);
    });

    it('lanza 409 si ya estaba activo', async () => {
        vi.mocked(Usuario.findByPk).mockResolvedValue(
            crearUsuarioFake({ activo: true }) as never
        );

        const error = await capturarError(activarUsuario(2));

        expect((error as AppError).statusCode).toBe(409);
        expect((error as AppError).message).toBe('El usuario ya está activo');
    });

    it('reactiva la cuenta', async () => {
        const usuario = crearUsuarioFake({ activo: false });
        vi.mocked(Usuario.findByPk).mockResolvedValue(usuario as never);

        const resultado = await activarUsuario(2);

        expect(usuario.update).toHaveBeenCalledWith({ activo: true });
        expect(resultado.activo).toBe(true);
    });
});
