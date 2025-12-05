const jwt = require('jsonwebtoken');

const SECRET_KEY = '12345678a'; 

const verificarToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    
    if (!authHeader) {
        console.log('Auth Middleware: No se envió header Authorization');
        return res.status(401).json({ mensaje: 'Token no proporcionado' });
    }

    const token = authHeader.replace('Bearer ', '');

    jwt.verify(token, SECRET_KEY, (err, decoded) => {
        if (err) {
            console.log('Auth Middleware: Error verificando token:', err.message);
            return res.status(403).json({ mensaje: 'Token inválido o expirado' });
        }
        
        // --- DIAGNÓSTICO ---
        console.log('Auth Middleware: Token válido');
        console.log('   Datos decodificados:', decoded.data); 
        // -------------------

        req.usuario = decoded.data; 
        next();
    });
};

const esAdmin = (req, res, next) => {
    const rol = req.usuario.rol; // Leemos el rol
    console.log(`Admin Middleware: El rol del usuario es '${rol}'`);

    if (rol !== 'admin') {
        console.log('Admin Middleware: Acceso denegado');
        return res.status(403).json({ 
            mensaje: `Acceso denegado. Se requiere rol de Administrador. Tu rol es: ${rol}` 
        });
    }
    console.log('Admin Middleware: Acceso concedido');
    next();
};

const tieneSuscripcion = (req, res, next) => {
    const estado = req.usuario.suscripcion_estado;
    const rol = req.usuario.rol;

    console.log(`Verificando Suscripción: Rol=${rol}, Estado=${estado}`);

    if (rol === 'admin' || estado === 'activa') {
        next();
    } else {
        console.log("Bloqueado por falta de suscripción activa");
        return res.status(403).json({ mensaje: 'Requiere suscripción activa.' });
    }
};

module.exports = { verificarToken, esAdmin, tieneSuscripcion };