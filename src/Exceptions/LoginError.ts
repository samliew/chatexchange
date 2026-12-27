import ChatExchangeError from "./ChatExchangeError";

export interface LoginErrorInfo {
    email?: string;
}

export class LoginError extends ChatExchangeError {
    public readonly email?: string;

    constructor(message: string, info: LoginErrorInfo = {}) {
        super(message);
        if (info.email !== undefined) {
            this.email = info.email;
        }
    }
}

export default LoginError;
