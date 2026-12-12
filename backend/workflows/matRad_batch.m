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
fprintf('MEDICALMATH_STAGE|initialization|Loading matRad runtime.\n');
fflush(stdout);
matRadRuntimeConfig = matRad_rc();

% Default values preserve the previously tested workflow.
medicalMathConfig = struct();

medicalMathConfig.dataset = 'TG119';
medicalMathConfig.numOfFractions = 30;
medicalMathConfig.maxIterations = 500;
medicalMathConfig.convergenceTolerance = 1e-10;
medicalMathConfig.objectiveDefinitions = [];
medicalMathConfig.radiationMode = 'photons';
medicalMathConfig.machine = 'Generic';
medicalMathConfig.gantryAngles = [0 72 144 216 288];
medicalMathConfig.couchAngles = [0 0 0 0 0];
medicalMathConfig.beamletWidthMm = 5;
medicalMathConfig.doseGridResolutionMm = 5;
medicalMathConfig.optimizer = 'IPOPT';
medicalMathConfig.quantityOpt = 'physicalDose';
medicalMathConfig.runSequencing = true;
medicalMathConfig.sequencingLevel = 5;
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
            'numOfFractions', 'maxIterations', 'convergenceTolerance', 'objectiveDefinitions', ...
            'radiationMode', 'machine', ...
            'gantryAngles', 'couchAngles', 'beamletWidthMm', ...
            'doseGridResolutionMm', 'optimizer', 'quantityOpt', ...
            'runSequencing', 'sequencingLevel', 'runDAO', 'runForwardDoseCheck', 'objectives'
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

% Older planning_config.json files created before dataset selection default to TG-119.
if ~isfield(medicalMathConfig, 'dataset') || isempty(medicalMathConfig.dataset)
    medicalMathConfig.dataset = 'TG119';
end

datasetKey = upper(strtrim(char(medicalMathConfig.dataset)));
switch datasetKey
    case 'TG119'
        datasetFilename = 'TG119.mat';
        datasetLabel = 'TG-119';
    case 'PROSTATE'
        datasetFilename = 'PROSTATE.mat';
        datasetLabel = 'CORT — Prostate';
    case 'LIVER'
        datasetFilename = 'LIVER.mat';
        datasetLabel = 'CORT — Liver';
    case 'HEAD_AND_NECK'
        datasetFilename = 'HEAD_AND_NECK.mat';
        datasetLabel = 'CORT — Head and Neck';
    otherwise
        error('Unsupported built-in dataset "%s".', datasetKey);
end

if ~isprop(matRadRuntimeConfig, 'matRadRoot') || isempty(matRadRuntimeConfig.matRadRoot)
    error('matRad runtime did not expose its installation root.');
end

datasetPath = fullfile( ...
    matRadRuntimeConfig.matRadRoot, 'matRad', 'phantoms', datasetFilename);
if exist(datasetPath, 'file') ~= 2
    error('Bundled matRad dataset file was not found: %s', datasetPath);
end

datasetVariables = load(datasetPath);
if ~isfield(datasetVariables, 'ct') || ...
        ~isfield(datasetVariables, 'cst') || ...
        isempty(datasetVariables.ct) || isempty(datasetVariables.cst)
    error('Dataset %s does not contain non-empty ct and cst variables.', datasetLabel);
end

ct = datasetVariables.ct;
cst = datasetVariables.cst;
medicalMathConfig.dataset = datasetKey;
medicalMathConfig.datasetLabel = datasetLabel;

if ~isfield(medicalMathConfig, 'planName') || isempty(medicalMathConfig.planName)
    medicalMathConfig.planName = [datasetLabel ' photon research plan'];
end

fprintf('MEDICALMATH_STAGE|dataset_loaded|Loaded %s from the bundled matRad dataset library.\n', datasetLabel);
fflush(stdout);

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
if isfield(medicalMathConfig, 'isocenterMm') && ...
        numel(medicalMathConfig.isocenterMm) == 3
    pln.propStf.isoCenter = double(medicalMathConfig.isocenterMm(:)');
else
    pln.propStf.isoCenter = matRad_getIsoCenter(cst, ct, 0);
end

% Dose grid.
% Explicitly select matRad 3.2.3's photon SVD pencil-beam engine.
pln.propDoseCalc.engine = 'SVDPB';
gridResolution = double(medicalMathConfig.doseGridResolutionMm);

pln.propDoseCalc.doseGrid.resolution.x = gridResolution;
pln.propDoseCalc.doseGrid.resolution.y = gridResolution;
pln.propDoseCalc.doseGrid.resolution.z = gridResolution;

% Optimization.
pln.propOpt.quantityOpt = char(medicalMathConfig.quantityOpt);
pln.propOpt.maxIter = double(medicalMathConfig.maxIterations);
% matRad 3.2.3 reads IPOPT settings from the optimizer object's options.
% Recursive assignment preserves IPOPT defaults while overriding these two.
pln.propOpt.optimizer = struct( ...
    'name', char(medicalMathConfig.optimizer), ...
    'options', struct( ...
        'max_iter', double(medicalMathConfig.maxIterations), ...
        'tol', double(medicalMathConfig.convergenceTolerance)));
pln.propOpt.runDAO = logical(medicalMathConfig.runDAO);
pln.propSeq.runSequencing = logical(medicalMathConfig.runSequencing);
% matRad 3.2.3 reads the number of MLC stratification levels here.
pln.propSeq.sequencingLevel = double(medicalMathConfig.sequencingLevel);

% Optional generic objective definitions.
% When one or more generic entries are supplied, they replace the
% dataset's default objectives for this calculation. Otherwise retain
% the original TG-119 target/OAR objective controls below.
objectiveDefinitions = medicalMathConfig.objectiveDefinitions;

if ~isempty(objectiveDefinitions)

    for structureIndex = 1:size(cst, 1)
        cst{structureIndex, 6} = {};
    end

    for objectiveIndex = 1:numel(objectiveDefinitions)

        definition = objectiveDefinitions(objectiveIndex);
        structureName = char(definition.structureName);

        structureIndex = find(strcmp(cst(:, 2), structureName), 1);
        if isempty(structureIndex)
            error('Objective %d references unknown structure "%s".', ...
                objectiveIndex, structureName);
        end

        structureRole = char(cst{structureIndex, 3});
        objectiveType = char(definition.type);
        penalty = double(definition.penalty);
        referenceDose = double(definition.doseGy);

        switch objectiveType
            case 'squaredDeviation'
                objective = DoseObjectives.matRad_SquaredDeviation( ...
                    penalty, referenceDose);

            case 'squaredUnderdosing'
                if ~strcmp(structureRole, 'TARGET')
                    error('Squared underdosing requires a TARGET structure: %s.', ...
                        structureName);
                end
                objective = DoseObjectives.matRad_SquaredUnderdosing( ...
                    penalty, referenceDose);

            case 'squaredOverdosing'
                if ~strcmp(structureRole, 'OAR')
                    error('Squared overdosing requires an OAR structure: %s.', ...
                        structureName);
                end
                objective = DoseObjectives.matRad_SquaredOverdosing( ...
                    penalty, referenceDose);

            case 'meanDose'
                objective = DoseObjectives.matRad_MeanDose( ...
                    penalty, referenceDose, char(definition.meanDoseFunction));

            case 'eud'
                objective = DoseObjectives.matRad_EUD( ...
                    penalty, referenceDose, double(definition.eudExponent));

            otherwise
                error('Unsupported objective type "%s".', objectiveType);
        end

        objectiveList = cst{structureIndex, 6};
        if isempty(objectiveList) || ~iscell(objectiveList)
            objectiveList = {};
        end
        objectiveList{end + 1} = struct(objective);
        cst{structureIndex, 6} = objectiveList;
    end

else

    % Backward-compatible TG-119 objective overrides.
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

% Optional independent forward-dose pass from the optimized fluence weights.
% This recalculates physical dose through the selected dose engine rather
% than multiplying the already computed dose-influence matrix.
forwardDoseVerification = struct();
forwardDoseVerification.requested = logical(medicalMathConfig.runForwardDoseCheck);
forwardDoseVerification.completed = false;
forwardDoseVerification.comparison = 'not_requested';

if forwardDoseVerification.requested
    fprintf('MEDICALMATH_STAGE|forward_dose|Recalculating dose directly from optimized fluence weights.\\n');
    fflush(stdout);

    if ~isfield(resultGUI, 'wUnsequenced') || isempty(resultGUI.wUnsequenced)
        error('Forward-dose verification requested, but optimized fluence weights are unavailable.');
    end

    forwardEngine = DoseEngines.matRad_DoseEngineBase.getEngineFromPln(pln);
    forwardResult = forwardEngine.calcDoseForward(ct, cst, stf, resultGUI.wUnsequenced);

    if ~isfield(forwardResult, 'physicalDose') || ...
            ~isequal(size(forwardResult.physicalDose), size(resultGUI.physicalDose))
        error('Independent forward-dose result does not match the optimized dose-grid dimensions.');
    end

    referenceDose = double(resultGUI.physicalDose(:));
    recalculatedDose = double(forwardResult.physicalDose(:));
    finiteMask = isfinite(referenceDose) & isfinite(recalculatedDose);

    if ~any(finiteMask)
        error('Forward-dose verification produced no finite voxel values.');
    end

    difference = recalculatedDose(finiteMask) - referenceDose(finiteMask);
    referenceMaximum = max(abs(referenceDose(finiteMask)));
    forwardDoseVerification.completed = true;
    forwardDoseVerification.comparison = 'optimized influence-matrix dose versus independent forward dose';
    forwardDoseVerification.finiteVoxelCount = double(nnz(finiteMask));
    forwardDoseVerification.meanAbsoluteDifferenceGy = double(mean(abs(difference)));
    forwardDoseVerification.maximumAbsoluteDifferenceGy = double(max(abs(difference)));
    forwardDoseVerification.rootMeanSquareDifferenceGy = double(sqrt(mean(difference .^ 2)));
    forwardDoseVerification.normalizedRmsDifferencePercent = ...
        double(100 * forwardDoseVerification.rootMeanSquareDifferenceGy / max(referenceMaximum, 1e-12));
    forwardDoseVerification.referenceMaximumDoseGy = double(referenceMaximum);
end
medicalMathConfig.forwardDoseVerification = forwardDoseVerification;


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
end

%% headless indicator calculation (DVH and quality indicators)
% The OCI worker runs Octave without a desktop display. In matRad 3.2.3,
% matRad_planAnalysis always creates a figure even when its plot flags are
% disabled. Calculate the same numerical outputs directly to avoid invoking
% the graphics toolkit in the server process.
fprintf('MEDICALMATH_STAGE|plan_analysis|Calculating DVH and treatment quality indicators without GUI plotting.\n');
fflush(stdout);

if isfield(resultGUI, 'RBExDose')
    analysisQuantity = 'RBExDose';
else
    analysisQuantity = 'physicalDose';
end

if ~isfield(resultGUI, analysisQuantity)
    error('matRad plan analysis cannot find dose quantity "%s".', analysisQuantity);
end

analysisDoseCube = resultGUI.(analysisQuantity);
resultGUI.dvh = matRad_calcDVH(cst, analysisDoseCube, 'cum');
resultGUI.qi = matRad_calcQualityIndicators( ...
    cst, pln, analysisDoseCube, [40 50 60], [2 5 95 98]);

fprintf('MEDICALMATH_STAGE|plan_analysis_complete|Headless DVH and quality-indicator calculations completed.\n');
fflush(stdout);
