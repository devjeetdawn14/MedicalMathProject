# Medical Math

**A web-based medical computing and research platform integrating GNU Octave and matRad.**

Medical Math is an educational and research-oriented project designed to explore computational methods used in medical physics and radiotherapy treatment planning.

The platform aims to connect a web-based interface with computational tools to perform calculations, optimization and treatment-plan analysis.

> **Project status:** Under Development  
> **Project type:** Research & Educational Prototype

## Objectives

- Integrate matRad computational capabilities into a web-based platform.
- Execute computational workflows through GNU Octave.
- Develop a user-friendly interface for interacting with medical computing tools.
- Explore dose calculation, treatment-plan optimization and analysis.
- Present computational results in an accessible format.

## Technology Stack

| Component | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| Backend | Node.js, Express.js |
| Computational Engine | GNU Octave |
| Medical Physics Framework | matRad |
| Optimization | IPOPT |
| Version Control | Git & GitHub |

## Project Architecture

```text
MedicalMathProject/
│
├── frontend/
│   ├── index.html
│   ├── style.css
│   └── script.js
│
├── backend/
│   ├── routes/
│   │   └── matrad.js
│   ├── services/
│   │   └── octave.js
│   ├── server.js
│   └── package.json
│
├── matRad/              # Git submodule
│
├── .gitignore
├── .gitmodules
└── README.md
```

## Current Development

- [x] Initial project structure
- [x] Basic frontend interface
- [x] Express backend initialization
- [x] GNU Octave integration setup
- [x] matRad integration setup
- [x] IPOPT optimization setup
- [ ] Complete frontend-backend integration
- [ ] Implement computational API workflows
- [ ] Display computational results
- [ ] Improve validation and error handling
- [ ] Testing and documentation

## Installation

### 1. Clone the repository

```bash
git clone --recurse-submodules https://github.com/devjeetdawn14/MedicalMathProject.git
cd MedicalMathProject
```

### 2. Install backend dependencies

```bash
cd backend
npm install
```

### 3. Configure the computational environment

Install and configure GNU Octave and the required matRad dependencies.

The computational environment must be configured separately on the local machine.

### 4. Start the backend

```bash
node server.js
```

### 5. Run the frontend

Open `frontend/index.html` using a local development server.

## Important Notice

Medical Math is currently an educational and research prototype.

It is not a certified medical device and must not be used for clinical diagnosis, treatment decisions or actual patient treatment.

All computational outputs require independent validation before any clinical interpretation.

## Third-Party Acknowledgements

This project integrates [matRad](https://github.com/e0404/matRad), an open-source radiotherapy treatment planning research framework.

matRad remains subject to its own licensing and attribution requirements. Its original source code and licensing terms are maintained by its respective contributors.

## Developer

**Devjeet Kumar Dawn**

- GitHub: [@devjeetdawn14](https://github.com/devjeetdawn14)
- LinkedIn: [Devjeet Dawn](https://www.linkedin.com/in/devjeet-dawn-183b2026b/)

**Project ID:** MM-DEVJEET-2026

---

Copyright © 2026 Devjeet Kumar Dawn.  
Medical Math — Research & Educational Prototype.
