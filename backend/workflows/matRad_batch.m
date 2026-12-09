% matRad script
%
% %%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%
%
% Copyright 2015-2026 the matRad development team.
%
% This file is part of the matRad project. It is subject to the license
% terms in the LICENSE file found in the top-level directory of this
% distribution and at https://github.com/e0404/matRad/LICENSE.md. No part
% of the matRad project, including this file, may be copied, modified,
% propagated, or distributed except according to the terms contained in the
% LICENSE file.
%
% %%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%

%% set matRad runtime configuration
fprintf('MEDICALMATH_STAGE|initialization|Loading matRad runtime and TG-119 dataset.\n');
fflush(stdout);
matRad_rc

% TG-119 remains the explicitly selected demonstration dataset.
load TG119.mat

% Default values preserve the previously tested workflow.
medicalMathConfig = struct();

medicalMathConfig.numOfFractions = 30;
medicalMathConfig.radiationMode = 'photons';
medicalMathConfig.machine = 'Generic';
medicalMathConfig.gantryAngles = [0 72 144 216 288];
medicalMathConfig.couchAngles = [0 0 0 0 0];
medicalMathConfig.beamletWidthMm = 5;
medicalMathConfig.doseGridResolutionMm = 5;
medicalMathConfig.optimizer = 'IPOPT';
medicalMathConfig.quantityOpt = 'physicalDose';
medicalMathConfig.runSequencing = true;
medicalMathConfig.runDAO = false;

medicalMathConfig.objectives = struct();

medicalMathConfig.objectives.target = struct( ...
    'enabled', false, ...
    'structureName', 'OuterTarget', ...
    'penalty', 800, ...
    'doseGy', 1.67);

medicalMathConfig.objectives.oar = struct( ...
    'enabled', false, ...
    'structureName', 'Core', ...
    'penalty', 400, ...
    'doseGy', 1);

% Read API-supplied settings when present.
scriptDir = fileparts(mfilename('fullpath'));
configPath = fullfile(scriptDir, 'planning_config.json');

if exist(configPath, 'file')
    try
        requestedConfig = jsondecode(fileread(configPath));

        requiredFields = {
            'numOfFractions', 'radiationMode', 'machine', ...
            'gantryAngles', 'couchAngles', 'beamletWidthMm', ...
            'doseGridResolutionMm', 'optimizer', 'quantityOpt', ...
            'runSequencing', 'runDAO', 'objectives'
        };

        for configIndex = 1:numel(requiredFields)
            fieldName = requiredFields{configIndex};

            if ~isfield(requestedConfig, fieldName)
                error('Planning configuration is missing field %s.', fieldName);
            end
        end

        medicalMathConfig = requestedConfig;

    catch configError
        error('Could not read planning configuration: %s', configError.message);
    end
end

% Set treatment-plan metadata.
pln.numOfFractions = double(medicalMathConfig.numOfFractions);
pln.radiationMode = char(medicalMathConfig.radiationMode);
pln.machine = char(medicalMathConfig.machine);

pln.bioModel = 'none';
pln.multScen = 'nomScen';

% Beam geometry.
pln.propStf.bixelWidth = double(medicalMathConfig.beamletWidthMm);
pln.propStf.gantryAngles = double(medicalMathConfig.gantryAngles(:)');
pln.propStf.couchAngles = double(medicalMathConfig.couchAngles(:)');
pln.propStf.isoCenter = matRad_getIsoCenter(cst, ct, 0);

% Dose grid.
gridResolution = double(medicalMathConfig.doseGridResolutionMm);

pln.propDoseCalc.doseGrid.resolution.x = gridResolution;
pln.propDoseCalc.doseGrid.resolution.y = gridResolution;
pln.propDoseCalc.doseGrid.resolution.z = gridResolution;

% Optimization.
pln.propOpt.quantityOpt = char(medicalMathConfig.quantityOpt);
pln.propOpt.optimizer = char(medicalMathConfig.optimizer);
pln.propOpt.runDAO = logical(medicalMathConfig.runDAO);
pln.propSeq.runSequencing = logical(medicalMathConfig.runSequencing);

% Optional objective overrides.
% When enabled, the selected TG-119 objective definitions replace the
% existing objective list for this calculation only.
targetObjective = medicalMathConfig.objectives.target;
oarObjective = medicalMathConfig.objectives.oar;

applyCustomObjectives = ...
    logical(targetObjective.enabled) || logical(oarObjective.enabled);

if applyCustomObjectives

    for structureIndex = 1:size(cst, 1)
        cst{structureIndex, 6} = {};
    end

    if logical(targetObjective.enabled)

        targetIndex = find( ...
            strcmp(cst(:, 2), char(targetObjective.structureName)) & ...
            strcmp(cst(:, 3), 'TARGET'), 1);

        if isempty(targetIndex)
            error('Selected target structure was not found or is not classified as TARGET.');
        end

        targetFunction = DoseObjectives.matRad_SquaredDeviation( ...
            double(targetObjective.penalty), ...
            double(targetObjective.doseGy));

        cst{targetIndex, 6} = {struct(targetFunction)};
    end

    if logical(oarObjective.enabled)

        oarIndex = find( ...
            strcmp(cst(:, 2), char(oarObjective.structureName)) & ...
            strcmp(cst(:, 3), 'OAR'), 1);

        if isempty(oarIndex)
            error('Selected OAR structure was not found or is not classified as OAR.');
        end

        oarFunction = DoseObjectives.matRad_SquaredOverdosing( ...
            double(oarObjective.penalty), ...
            double(oarObjective.doseGy));

        cst{oarIndex, 6} = {struct(oarFunction)};
    end
end

%% initial visualization and change objective function settings if desired
% matRadGUI

%% generate steering file
fprintf('MEDICALMATH_STAGE|steering|Generating beam geometry and steering file.\n');
fflush(stdout);
stf = matRad_generateStf(ct,cst,pln);

%% dose calculation
fprintf('MEDICALMATH_STAGE|dose_influence|Calculating the dose influence matrix.\n');
fflush(stdout);
dij = matRad_calcDoseInfluence(ct, cst, stf, pln);

%% inverse planning for imrt
fprintf('MEDICALMATH_STAGE|fluence_optimization|Optimizing beam fluence using the configured optimizer.\n');
fflush(stdout);
resultGUI  = matRad_fluenceOptimization(dij,cst,pln);

%% sequencing (optional)
if logical(medicalMathConfig.runSequencing)
    fprintf('MEDICALMATH_STAGE|sequencing|Running multileaf collimator sequencing.\n');
    fflush(stdout);
    resultGUI = matRad_sequencing(resultGUI,stf,dij,pln);
else
    fprintf('MEDICALMATH_STAGE|sequencing_skipped|MLC sequencing was disabled in the submitted configuration.\n');
    fflush(stdout);
end

%% direct aperture optimization (optional)
if strcmp(pln.radiationMode,'photons') && pln.propOpt.runDAO
    if ~logical(medicalMathConfig.runSequencing)
        error('DAO requires MLC sequencing to be enabled in this workflow.');
    end
    resultGUI = matRad_directApertureOptimization(dij,cst,resultGUI.apertureInfo,resultGUI,pln);
    matRad_visApertureInfo(resultGUI.apertureInfo);
end

%% indicator calculation and show DVH and QI
fprintf('MEDICALMATH_STAGE|plan_analysis|Calculating DVH and treatment quality indicators.\n');
fflush(stdout);
resultGUI = matRad_planAnalysis(resultGUI,ct,cst,stf,pln);
