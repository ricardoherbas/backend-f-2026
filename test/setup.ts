// Variables de entorno mínimas para los tests (se cargan antes de cada archivo de test).
// Los tests NO usan la base de datos real: los modelos de Sequelize se mockean.
process.env.JWT_SECRET = 'secreto-solo-para-tests';
process.env.FRONTEND_URL = 'http://localhost:5173';
