import {DataTypes, Model, CreationOptional} from 'sequelize';
import {sequelize} from '../config/conexion-bd';

export class VerificacionEmail extends Model {
    declare id: CreationOptional<number>;
    declare usuario_id: number;
    declare vinculo_id: number;
    declare codigo_hash: string;
    declare expira_en: Date;
    declare intentos: CreationOptional<number>;
    declare usado: CreationOptional<boolean>;
    declare creado_en: CreationOptional<Date>;
}

VerificacionEmail.init(
    {
        id: {
            type: DataTypes.INTEGER,
            autoIncrement: true,
            primaryKey: true
        },
        usuario_id: {
            type: DataTypes.INTEGER,
            allowNull: false,
            references: {
                model: 'usuarios',
                key: 'id'
            },
            onDelete: 'CASCADE'
        },
        vinculo_id: {
            type: DataTypes.INTEGER,
            allowNull: false,
            references: {
                model: 'vinculos_familiares',
                key: 'id'
            },
            onDelete: 'CASCADE'
        },
        codigo_hash: {
            type: DataTypes.STRING(64),
            allowNull: false
        },
        expira_en: {
            type: DataTypes.DATE,
            allowNull: false
        },
        intentos: {
            type: DataTypes.INTEGER,
            allowNull: false,
            defaultValue: 0
        },
        usado: {
            type: DataTypes.BOOLEAN,
            allowNull: false,
            defaultValue: false
        },
        creado_en: {
            type: DataTypes.DATE,
            allowNull: false,
            defaultValue: DataTypes.NOW
        }
    },
    {
        sequelize,
        tableName: 'verificaciones_email',
        timestamps: false
    }
);
