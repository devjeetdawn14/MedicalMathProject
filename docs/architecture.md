# Medical Math — System Architecture

## 1. Overview

Medical Math is designed as a web-based research and educational platform connecting a browser-based frontend to medical computing workflows.

## 2. Technology Layers

### Frontend
- HTML
- CSS
- JavaScript
- Responsible for user interaction and displaying computational results.

### Backend
- Node.js
- Express.js
- Responsible for API requests, input validation and communication with the computational engine.

### Computational Layer
- GNU Octave
- matRad
- IPOPT
- Responsible for executing supported computational workflows and optimization.

## 3. Intended Data Flow

1. The user enters information through the frontend.
2. The frontend sends a request to the Express backend.
3. The backend validates the request.
4. The backend invokes the appropriate Octave workflow.
5. Octave executes the relevant matRad computations.
6. The backend collects and processes the output.
7. The frontend displays the returned results.

## 4. Architecture Diagram

```text
USER
 |
 v
FRONTEND
HTML / CSS / JavaScript
 |
 | HTTP Request
 v
BACKEND
Node.js / Express.js
 |
 | Computational Request
 v
GNU OCTAVE
 |
 v
matRad
 |
 v
IPOPT
 |
 | Computation Results
 v
BACKEND
 |
 | JSON Response
 v
FRONTEND
 |
 v
RESULT DISPLAY
```

## 5. Current Development Status

This document describes the intended architecture. Individual workflows and integrations are still under development and must be tested before being considered complete.

## 6. Safety and Validation

Medical Math is a research and educational prototype. Its outputs are not validated for clinical use.
