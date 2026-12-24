const SNAKE_CASE_PATTERN = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function validateValueAgainstProperty(value, schema, path, errors) {
    if (schema.type === "string") {
        if (typeof value !== "string") {
            errors.push(`${path}: harus bertipe string`);
            return;
        }
        if (schema.minLength !== undefined && value.length < schema.minLength) {
            errors.push(`${path}: panjang minimal ${schema.minLength} karakter`);
        }
        if (schema.maxLength !== undefined && value.length > schema.maxLength) {
            errors.push(`${path}: panjang maksimal ${schema.maxLength} karakter`);
        }
    }
    else if (schema.type === "number") {
        if (typeof value !== "number" || !Number.isFinite(value)) {
            errors.push(`${path}: harus bertipe number valid`);
            return;
        }
        if (schema.minimum !== undefined && value < schema.minimum) {
            errors.push(`${path}: nilai minimal ${schema.minimum}`);
        }
        if (schema.maximum !== undefined && value > schema.maximum) {
            errors.push(`${path}: nilai maksimal ${schema.maximum}`);
        }
    }
    else if (schema.type === "integer") {
        if (typeof value !== "number" || !Number.isInteger(value)) {
            errors.push(`${path}: harus bertipe integer`);
            return;
        }
        if (schema.minimum !== undefined && value < schema.minimum) {
            errors.push(`${path}: nilai minimal ${schema.minimum}`);
        }
        if (schema.maximum !== undefined && value > schema.maximum) {
            errors.push(`${path}: nilai maksimal ${schema.maximum}`);
        }
    }
    else if (schema.type === "boolean") {
        if (typeof value !== "boolean") {
            errors.push(`${path}: harus bertipe boolean`);
            return;
        }
    }
    else if (schema.type === "array") {
        if (!Array.isArray(value)) {
            errors.push(`${path}: harus bertipe array`);
            return;
        }
        if (schema.items) {
            value.forEach((item, index) => {
                validateValueAgainstProperty(item, schema.items, `${path}[${index}]`, errors);
            });
        }
    }
    else if (schema.type === "object") {
        if (!isPlainObject(value)) {
            errors.push(`${path}: harus bertipe object`);
            return;
        }
        if (schema.required) {
            for (const reqKey of schema.required) {
                if (!(reqKey in value) || value[reqKey] === undefined) {
                    errors.push(`${path}.${reqKey}: field wajib belum diisi`);
                }
            }
        }
        if (schema.properties) {
            for (const [key, propVal] of Object.entries(value)) {
                const propSchema = schema.properties[key];
                if (!propSchema) {
                    if (schema.additionalProperties === false) {
                        errors.push(`${path}.${key}: field tidak diizinkan oleh skema`);
                    }
                    continue;
                }
                validateValueAgainstProperty(propVal, propSchema, `${path}.${key}`, errors);
            }
        }
    }
    if (schema.enum && schema.enum.length > 0) {
        const allowed = schema.enum.some((candidate) => Object.is(candidate, value));
        if (!allowed) {
            errors.push(`${path}: nilai "${String(value)}" tidak valid; pilihan: ${schema.enum.join(", ")}`);
        }
    }
}
export function validateInputAgainstSchema(input, schema) {
    const errors = [];
    if (!isPlainObject(input)) {
        return {
            valid: false,
            errors: ["argumen: harus berupa object JSON"],
        };
    }
    for (const requiredField of schema.required) {
        if (!(requiredField in input) || input[requiredField] === undefined) {
            errors.push(`argumen.${requiredField}: field wajib belum diisi`);
        }
    }
    for (const [key, value] of Object.entries(input)) {
        const propSchema = schema.properties[key];
        if (!propSchema) {
            if (schema.additionalProperties === false) {
                errors.push(`argumen.${key}: field tidak dikenal / tidak diizinkan`);
            }
            continue;
        }
        if (value === undefined) {
            continue;
        }
        validateValueAgainstProperty(value, propSchema, `argumen.${key}`, errors);
    }
    return {
        valid: errors.length === 0,
        errors,
    };
}
export function validateToolDefinition(tool) {
    const errors = [];
    if (!SNAKE_CASE_PATTERN.test(tool.name)) {
        errors.push(`tool.name "${tool.name}" wajib berformat snake_case huruf kecil`);
    }
    if (tool.description.trim().length < 10) {
        errors.push(`tool "${tool.name}": description minimal 10 karakter`);
    }
    if (tool.isReadOnly && tool.isMutating) {
        errors.push(`tool "${tool.name}": tidak boleh isReadOnly dan isMutating sekaligus`);
    }
    if (!tool.isReadOnly && !tool.isMutating) {
        errors.push(`tool "${tool.name}": wajib memilih tepat satu antara isReadOnly atau isMutating`);
    }
    for (const reqField of tool.inputSchema.required) {
        if (!(reqField in tool.inputSchema.properties)) {
            errors.push(`tool "${tool.name}": required field "${reqField}" tidak ada di inputSchema.properties`);
        }
    }
    for (const reqField of tool.outputSchema.required) {
        if (!(reqField in tool.outputSchema.properties)) {
            errors.push(`tool "${tool.name}": required field "${reqField}" tidak ada di outputSchema.properties`);
        }
    }
    return {
        valid: errors.length === 0,
        errors,
    };
}
