import { vi } from 'vitest';

import { Familiar } from '../../models';
import {
    actualizarFamiliar,
    crearFamiliar,
    eliminarFamiliar,
    generarReporteFamiliares,
    listarFamiliares,
    listarFamiliaresPaginado,
    obtenerFamiliar
} from '../../services/familiar.service';
import { describirServicioPersonaPerfil } from '../helpers/servicioPersonaPerfil';

vi.mock('../../models', async () => {
    const { crearModelosMock } = await import('../helpers/modelos.mock');
    return crearModelosMock();
});

describirServicioPersonaPerfil({
    etiqueta: 'familiar',
    modelo: Familiar as never,
    servicio: {
        crear: crearFamiliar,
        obtener: obtenerFamiliar,
        listar: listarFamiliares,
        listarPaginado: listarFamiliaresPaginado as never,
        actualizar: actualizarFamiliar,
        eliminar: eliminarFamiliar,
        generarReporte: generarReporteFamiliares as never
    },
    mensajes: {
        noEncontrado: 'Familiar no encontrado',
        yaEs: 'La persona ya es familiar',
        yaEsOtro: 'La persona ya es otro familiar'
    },
    tituloReporte: 'Familiares'
});
