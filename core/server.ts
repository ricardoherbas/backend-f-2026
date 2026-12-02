import express from 'express';
import cors from 'cors';
import authRouter from '../routes/auth.route';
import usuarioRouter from '../routes/usuarios.route';
import administradorRouter from '../routes/administrador.route';
import secretariaRouter from '../routes/secretaria.route';
import cuidadoraRouter from '../routes/cuidadora.route';
import familiarRouter from '../routes/familiar.route';
import pacienteRouter from '../routes/paciente.route';
import vinculoFamiliarRouter from '../routes/vinculoFamiliar.route';
import turnoRouter from '../routes/turno.route';
import asignacionRouter from '../routes/asignacion.route';
import medicamentoRouter from '../routes/medicamentos.route';
import tratamientoRouter from '../routes/tratamiento.route';
import parteDiarioRouter from '../routes/parteDiario.route';
import pagoRouter from '../routes/pago.route';
import dashboardRouter from '../routes/dashboard.route';
import {errorMiddleware} from '../middlewares/error.middleware';
import personasRouter from '../routes/personas.route';

export class Server {
    public app;
    public port: number;

    constructor() {
        this.app = express();
        this.port =
            Number(process.env.PORT) || 3000;

        this.middleware();
        this.rutas();
        this.errorHandlerGlobal();
    }

    middleware() {
        const frontendUrl = process.env.FRONTEND_URL?.trim().replace(/\/+$/, '');

        if (!frontendUrl) {
            throw new Error('Falta la variable FRONTEND_URL para configurar el CORS');
        }

        this.app.use(cors({
            // Solo se permite el origen del frontend. Las peticiones sin
            // cabecera Origin (curl, Postman, servidor a servidor) no pasan por CORS.
            origin: (origin, callback) => {
                callback(null, !origin || origin === frontendUrl);
            },
            // Permite al front leer el nombre del archivo en las descargas.
            exposedHeaders: ['Content-Disposition']
        }));
        this.app.use(express.json());
    }

    rutas() {
        this.app.use('/api/auth', authRouter);
        this.app.use('/api/usuarios', usuarioRouter);
        this.app.use('/api/administradores', administradorRouter);
        this.app.use('/api/secretarias', secretariaRouter);
        this.app.use('/api/cuidadoras', cuidadoraRouter);
        this.app.use('/api/familiares', familiarRouter);
        this.app.use('/api/pacientes', pacienteRouter);
        this.app.use('/api/vinculosFamiliares', vinculoFamiliarRouter);
        this.app.use('/api/turnos', turnoRouter);
        this.app.use('/api/asignaciones', asignacionRouter);
        this.app.use('/api/medicamentos', medicamentoRouter);
        this.app.use('/api/tratamientos', tratamientoRouter);
        this.app.use('/api/partesDiarios', parteDiarioRouter);
        this.app.use('/api/pagos', pagoRouter);
        this.app.use('/api/dashboard', dashboardRouter);
        this.app.use('/api/personas', personasRouter);
    }

    errorHandlerGlobal() {this.app.use(errorMiddleware);}

    getApp() {return this.app;}

    listen() {this.app.listen(this.port, '0.0.0.0', () => {
                console.log(`La API está escuchando en el puerto: ${this.port}`);
            }
        );
    }
}
