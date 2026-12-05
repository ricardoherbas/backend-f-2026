import { vi } from 'vitest';

import { Cuidadora } from '../../models';
import {
    actualizarCuidadora,
    crearCuidadora,
    eliminarCuidadora,
    generarReporteCuidadoras,
    listarCuidadoras,
    listarCuidadorasPaginado,
    obtenerCuidadora
} from '../../services/cuidadora.service';
import { describirServicioPersonaPerfil } from '../helpers/servicioPersonaPerfil';

vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});

describirServicioPersonaPerfil({
    etiqueta: 'cuidadora',
    modelo: Cuidadora as never,
    servicio: {
        crear: crearCuidadora,
        obtener: obtenerCuidadora,
        listar: listarCuidadoras,
        listarPaginado: listarCuidadorasPaginado as never,
        actualizar: actualizarCuidadora,
        eliminar: eliminarCuidadora,
        generarReporte: generarReporteCuidadoras as never
    },
    mensajes: {
        noEncontrado: 'Cuidadora no encontrada',
        yaEs: 'La persona ya es cuidadora',
        yaEsOtro: 'La persona ya es otra cuidadora'
    },
    tituloReporte: 'Cuidadoras'
});
