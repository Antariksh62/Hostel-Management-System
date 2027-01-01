import { createContext, useContext } from "react";

export const SocketContext = createContext({ socket: null, isConnected: false, isReconnecting: false });
export const useSocket = () => useContext(SocketContext);
