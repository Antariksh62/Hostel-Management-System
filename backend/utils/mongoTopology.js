const mongoose = require("mongoose");

/**
 * Inspects the active Mongoose connection topology to determine whether
 * multi-document ACID transactions are supported (replica set or mongos).
 */
async function getMongoTopologyStatus(conn = mongoose.connection) {
    if (!conn || conn.readyState !== 1 || !conn.db) {
        return {
            connected: false,
            topologyType: "disconnected",
            setName: null,
            isReplicaSet: false,
            isMongos: false,
            supportsTransactions: false,
            databaseName: null
        };
    }

    try {
        const hello = await conn.db.command({ hello: 1 });
        const setName = hello.setName || null;
        const isMongos = hello.msg === "isdbgrid";
        const isReplicaSet = Boolean(setName);
        const supportsTransactions = isReplicaSet || isMongos;
        const topologyType = isMongos ? "mongos" : (isReplicaSet ? "replicaSet" : "standalone");

        return {
            connected: true,
            topologyType,
            setName,
            isReplicaSet,
            isMongos,
            supportsTransactions,
            databaseName: conn.name || conn.db.databaseName || null
        };
    } catch (err) {
        return {
            connected: true,
            topologyType: "unknown",
            setName: null,
            isReplicaSet: false,
            isMongos: false,
            supportsTransactions: false,
            databaseName: conn.name || null,
            error: err.message
        };
    }
}

module.exports = { getMongoTopologyStatus };
