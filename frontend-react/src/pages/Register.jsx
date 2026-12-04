import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';

const Register = () => {
    return (
        <div className="auth-container">
            <div className="auth-card">
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '1rem' }}>
                    <div className="stat-icon" style={{ width: '4rem', height: '4rem', fontSize: '2rem' }}>
                        <ShieldAlert />
                    </div>
                </div>
                <h2>Staff &amp; Warden Registration Disabled</h2>
                <p className="text-muted" style={{ marginTop: '0.75rem', marginBottom: '1.25rem', lineHeight: 1.5 }}>
                    Self-registration for Staff, Warden, and Administrative accounts is disabled for security.
                    Please contact the Main Administrator to provision your account.
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <Link to="/student-login" className="btn" style={{ textAlign: 'center', textDecoration: 'none' }}>
                        Student OTP Login
                    </Link>
                    <Link to="/" className="text-primary" style={{ textAlign: 'center', fontSize: '0.9rem' }}>
                        Back to Staff / Admin Sign In
                    </Link>
                </div>
            </div>
        </div>
    );
};

export default Register;
