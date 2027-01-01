import React, { useContext, useEffect, useState, useRef } from 'react';
import { io } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import { AuthContext } from './AuthContext';

import { SocketContext } from "./socket-context";

export const SocketProvider = ({ children }) => {
    const { user, loading, revalidateUser } = useContext(AuthContext);
    const queryClient = useQueryClient();
    const [connection, setConnection] = useState(null);
    const socket = connection?.user === user ? connection.socket : null;
    const [isConnected, setIsConnected] = useState(false);
    const [isReconnecting, setIsReconnecting] = useState(false);

    // Sliding window for event deduplication and version tracking
    const seenEventIdsRef = useRef(new Set());
    const complaintVersionsRef = useRef(new Map());

    useEffect(() => {
        const token = sessionStorage.getItem('token');

        if (!user || !token || loading) return;
        let disposed = false;

        // Initialize single Socket.IO connection
        const socketUrl =
            import.meta.env.VITE_SOCKET_URL ||
            (import.meta.env.VITE_API_BASE_URL ? import.meta.env.VITE_API_BASE_URL.replace(/\/api\/?$/, "") : null) ||
            'http://localhost:5000';

        // Use dynamic auth callback so token refreshes are immediately reflected upon reconnect
        const socketInstance = io(socketUrl, {
            auth: (cb) => {
                cb({ token: sessionStorage.getItem('token') });
            },
            transports: ['websocket', 'polling'],
            reconnection: true,
            reconnectionAttempts: Infinity,
            reconnectionDelay: 1000,
            reconnectionDelayMax: 5000
        });

        // Intercept incoming event packets for client-side deduplication & out-of-order protection
        const originalOnevent = socketInstance.onevent.bind(socketInstance);
        socketInstance.onevent = function (packet) {
            const args = packet.data || [];
            const [, payload] = args;

            if (payload && typeof payload === 'object') {
                // 1. Stable eventId deduplication
                if (payload.eventId) {
                    if (seenEventIdsRef.current.has(payload.eventId)) {
                        return; // Drop duplicate event delivery
                    }
                    if (seenEventIdsRef.current.size >= 500) {
                        const oldest = seenEventIdsRef.current.values().next().value;
                        seenEventIdsRef.current.delete(oldest);
                    }
                    seenEventIdsRef.current.add(payload.eventId);
                }

                // 2. Out-of-order rejection using document version
                if (payload.complaintId && payload.version !== undefined && payload.version !== null) {
                    const cid = String(payload.complaintId);
                    const currentVersion = complaintVersionsRef.current.get(cid);
                    if (currentVersion !== undefined && payload.version < currentVersion) {
                        return; // Drop stale out-of-order event
                    }
                    complaintVersionsRef.current.set(cid, payload.version);
                    if (complaintVersionsRef.current.size >= 1000) {
                        const oldestCid = complaintVersionsRef.current.keys().next().value;
                        complaintVersionsRef.current.delete(oldestCid);
                    }
                }
            }

            originalOnevent(packet);
        };

        socketInstance.on('connect', () => {
            setConnection({ user, socket: socketInstance });
            setIsConnected(true);
            setIsReconnecting(false);

            // Reconcile all dashboard queries with REST source-of-truth upon initial connect & reconnect
            if (queryClient) {
                queryClient.invalidateQueries();
            }
        });

        socketInstance.on('disconnect', (reason) => {
            setIsConnected(false);
            if (reason === 'io server disconnect' && sessionStorage.getItem('token')) {
                revalidateUser().finally(() => {
                    if (!disposed && sessionStorage.getItem('token')) socketInstance.connect();
                });
            }
        });

        socketInstance.on('reconnect_attempt', () => {
            setIsReconnecting(true);
        });

        socketInstance.on('reconnect', () => {
            setIsConnected(true);
            setIsReconnecting(false);
            if (queryClient) {
                queryClient.invalidateQueries();
            }
        });

        socketInstance.on('connect_error', (err) => {
            setIsConnected(false);
            setIsReconnecting(false);
            const msg = String(err?.message || '').toLowerCase();
            if (msg.includes('deactivated') || msg.includes('eligibility revoked')) {
                socketInstance.disconnect();
            }
        });

        return () => {
            disposed = true;
            socketInstance.disconnect();
        };
    }, [user, loading, queryClient, revalidateUser]);

    return (
        <SocketContext.Provider value={{ socket, isConnected: Boolean(socket && isConnected), isReconnecting: Boolean(socket && isReconnecting) }}>
            {children}
        </SocketContext.Provider>
    );
};
