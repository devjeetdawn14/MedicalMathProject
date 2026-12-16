% Medical Math - imported CT + RTSTRUCT research planning workflow
% Educational/research use only. This script is separate from the TG-119 demo.
% It supports photons, protons and carbon with Generic matRad base data,
% plus only the biology models/quantities exposed by matRad 3.2.3 and
% compatible with the selected engine. It never edits the imported MAT file.

fprintf('MEDICALMATH_STAGE|initialization|Preparing imported CT research planning workflow.\n');
fflush(stdout);

matRad_rc;
matRad_cfg = MatRad_Config.instance();
matRad_cfg.disableGUI = true;

configPath = getenv('MEDICALMATH_PATIENT_PLAN_CONFIG');
if isempty(configPath) || exist(configPath, 'file') ~= 2
    error('Imported CT planning configuration was not found.');
end

config = jsondecode(fileread(configPath));
matPath = char(config.matPath);
outputDirectory = char(config.outputDirectory);
roleEntries = config.roleReview.roles;
planConfig = config.plan;

% Optional synthetic respiratory motion for an explicit 4D research calculation.
% The supplied amplitude is in millimetres; matRad_addMovement expects voxels.
syntheticMotion = planConfig.syntheticMotion;
fourDAccumulatedDose = [];
fourDMetadata = struct();
fourDMetadata.available = false;
fourDMetadata.method = 'not_requested';
fourDMetadata.note = 'No synthetic 4D motion accumulation was requested.';

if exist(matPath, 'file') ~= 2
    error('The imported patient_data.mat file was not found.');
end
if exist(outputDirectory, 'dir') ~= 7
    mkdir(outputDirectory);
end

fprintf('MEDICALMATH_STAGE|loading_dataset|Loading imported CT and native structure masks.\n');
fflush(stdout);

loadedData = load(matPath, 'ct', 'cst');
if ~isfield(loadedData, 'ct') || ~isfield(loadedData, 'cst')
    error('The imported MAT file must contain ct and cst variables.');
end

ct = loadedData.ct;
cst = loadedData.cst;

if isempty(ct) || ~isfield(ct, 'cubeHU') || isempty(ct.cubeHU) || isempty(ct.cubeHU{1})
    error('The imported CT volume is invalid or empty.');
end
if isempty(cst) || size(cst, 2) < 6
    error('The imported matRad structure set is invalid.');
end

% Revalidate the native CT grid and every imported structure mask immediately
% before planning. This guards against stale, edited or mismatched MAT data.
ctVolume = ct.cubeHU{1};
ctDimensions = size(ctVolume);
if numel(ctDimensions) ~= 3 || any(ctDimensions < 1) || ...
        ~isnumeric(ctVolume) || ~isreal(ctVolume) || ...
        any(~isfinite(double(ctVolume(:))))
    error('Pre-calculation validation failed: CT must be a finite real 3D voxel volume.');
end
if ~isfield(ct, 'resolution') || ~all(isfield(ct.resolution, {'x', 'y', 'z'}))
    error('Pre-calculation validation failed: CT voxel spacing is missing.');
end
ctSpacingMm = [double(ct.resolution.x), double(ct.resolution.y), double(ct.resolution.z)];
if any(~isfinite(ctSpacingMm)) || any(ctSpacingMm <= 0)
    error('Pre-calculation validation failed: CT voxel spacing must be positive and finite.');
end
if ~all(isfield(ct, {'x', 'y', 'z'})) || ...
        numel(ct.x) ~= ctDimensions(2) || ...
        numel(ct.y) ~= ctDimensions(1) || ...
        numel(ct.z) ~= ctDimensions(3) || ...
        any(~isfinite(double(ct.x(:)))) || ...
        any(~isfinite(double(ct.y(:)))) || ...
        any(~isfinite(double(ct.z(:))))
    error('Pre-calculation validation failed: CT patient-coordinate axes do not match the native voxel grid.');
end
if ~isfield(ct, 'cubeDim') || ~isequal(double(ct.cubeDim(:)'), double(ctDimensions(:)'))
    error('Pre-calculation validation failed: CT cube dimensions disagree with the voxel volume.');
end

validatedNames = cell(size(cst, 1), 1);
for validationIndex = 1:size(cst, 1)
    roiName = strtrim(char(cst{validationIndex, 2}));
    if isempty(roiName) || any(strcmp(validatedNames(1:validationIndex-1), roiName))
        error('Pre-calculation validation failed: structure names must be non-empty and unique.');
    end
    validatedNames{validationIndex} = roiName;
    roiIndices = cst{validationIndex, 4};
    if iscell(roiIndices)
        if numel(roiIndices) ~= 1
            error('Pre-calculation validation failed: structure "%s" is not one supported 3D mask.', roiName);
        end
        roiIndices = roiIndices{1};
    end
    if ~isempty(roiIndices) && (~isnumeric(roiIndices) || ~isreal(roiIndices) || ...
            any(~isfinite(double(roiIndices(:)))) || ...
            any(double(roiIndices(:)) ~= fix(double(roiIndices(:)))) || ...
            any(double(roiIndices(:)) < 1) || ...
            any(double(roiIndices(:)) > numel(ctVolume)) || ...
            numel(unique(double(roiIndices(:)))) ~= numel(roiIndices))
        error('Pre-calculation validation failed: structure "%s" has invalid or duplicate CT voxel indices.', roiName);
    end
end

fprintf('MEDICALMATH_STAGE|integrity_validation|CT geometry and %d structure masks passed pre-calculation validation.\\n', size(cst, 1));
fflush(stdout);

% Normalize role names only by trimming surrounding whitespace. The
% original structure names in the MAT file are not changed.
reviewNames = cell(1, numel(roleEntries));
reviewRoles = cell(1, numel(roleEntries));
for i = 1:numel(roleEntries)
    reviewNames{i} = strtrim(char(roleEntries(i).name));
    reviewRoles{i} = upper(strtrim(char(roleEntries(i).role)));
end

for i = 1:size(cst, 1)
    structureName = strtrim(char(cst{i, 2}));
    roleIndex = find(strcmp(reviewNames, structureName), 1);

    if isempty(roleIndex)
        error('No saved role review exists for imported structure "%s".', structureName);
    end

    reviewedRole = reviewRoles{roleIndex};
    if strcmp(reviewedRole, 'IGNORE')
        continue;
    elseif ~any(strcmp(reviewedRole, {'TARGET', 'OAR'}))
        error('Invalid reviewed role for structure "%s".', structureName);
    end

    indices = cst{i, 4};
    if iscell(indices)
        if isempty(indices)
            voxelIndices = [];
        else
            voxelIndices = indices{1};
        end
    else
        voxelIndices = indices;
    end

    if strcmp(reviewedRole, 'TARGET') && isempty(voxelIndices)
        error('TARGET structure "%s" has no imported contour voxels.', structureName);
    end

    % Explicit review overrides matRad's initial ROI-name heuristic.
    cst{i, 3} = reviewedRole;

    metadata = cst{i, 5};
    if isempty(metadata) || ~isstruct(metadata)
        metadata = struct();
    end
    if strcmp(reviewedRole, 'TARGET')
        metadata.Priority = 1;
    else
        metadata.Priority = 2;
    end
    if isfield(roleEntries(roleIndex), 'alphaX') && ...
            ~isempty(roleEntries(roleIndex).alphaX) && ...
            isnumeric(roleEntries(roleIndex).alphaX) && ...
            isscalar(roleEntries(roleIndex).alphaX) && ...
            isfinite(roleEntries(roleIndex).alphaX) && roleEntries(roleIndex).alphaX > 0
        metadata.alphaX = double(roleEntries(roleIndex).alphaX);
    end
    if isfield(roleEntries(roleIndex), 'betaX') && ...
            ~isempty(roleEntries(roleIndex).betaX) && ...
            isnumeric(roleEntries(roleIndex).betaX) && ...
            isscalar(roleEntries(roleIndex).betaX) && ...
            isfinite(roleEntries(roleIndex).betaX) && roleEntries(roleIndex).betaX > 0
        metadata.betaX = double(roleEntries(roleIndex).betaX);
    end
    cst{i, 5} = metadata;

    % Build objectives from the submitted plan configuration below.
    cst{i, 6} = {};
end

% Exclude structures explicitly marked IGNORE from this working planning
% copy only. The original patient_data.mat remains unchanged.
keepStructure = true(size(cst, 1), 1);
for i = 1:size(cst, 1)
    roleIndex = find(strcmp(reviewNames, strtrim(char(cst{i, 2}))), 1);
    if isempty(roleIndex)
        error('Missing role review for structure "%s".', char(cst{i, 2}));
    end
    if strcmp(reviewRoles{roleIndex}, 'IGNORE')
        keepStructure(i) = false;
    end
end
cst = cst(keepStructure, :);

if syntheticMotion.enabled
    if ~all(isfield(ct, {'resolution', 'cubeDim'})) || ...
            ~all(isfield(ct.resolution, {'x', 'y', 'z'}))
        error('Synthetic 4D motion requires CT voxel spacing metadata.');
    end

    voxelSpacingMm = [double(ct.resolution.x), ...
        double(ct.resolution.y), double(ct.resolution.z)];
    if any(~isfinite(voxelSpacingMm)) || any(voxelSpacingMm <= 0)
        error('Synthetic 4D motion requires positive finite CT spacing in millimetres.');
    end

    amplitudeMm = double(syntheticMotion.amplitudeMmXYZ(:)');
    amplitudeVoxels = amplitudeMm ./ voxelSpacingMm;

    fprintf('MEDICALMATH_STAGE|synthetic_4d_motion|Creating %d synthetic motion phases using a %.3f second period.\n', ...
        double(syntheticMotion.phaseCount), double(syntheticMotion.motionPeriodSeconds));
    fflush(stdout);

    [ct, cst] = matRad_addMovement( ...
        ct, cst, ...
        double(syntheticMotion.motionPeriodSeconds), ...
        double(syntheticMotion.phaseCount), ...
        amplitudeVoxels, ...
        'dvfType', 'pull');

    fourDMetadata.available = true;
    fourDMetadata.method = 'matRad_addMovement + matRad_calc4dDose + DDM pull-DVF mapping';
    fourDMetadata.phaseCount = double(syntheticMotion.phaseCount);
    fourDMetadata.motionPeriodSeconds = double(syntheticMotion.motionPeriodSeconds);
    fourDMetadata.amplitudeMmXYZ = amplitudeMm;
    fourDMetadata.dvftype = 'pull';
    fourDMetadata.deliveryModel = 'Uniform distribution of optimized beamlet weights over synthetic motion phases.';
    fourDMetadata.optimizationModel = ...
        'Nominal photon fluence optimization; this is not robust-motion optimization.';
    fourDMetadata.accumulationDomain = ...
        'Union of the reviewed TARGET/OAR structure masks; voxels outside that union are not accumulated.';
    fourDMetadata.note = ...
        'Synthetic sinusoidal motion only. This is not measured patient motion, measured 4D CT, robust-motion optimization or a clinical dose assessment.';
end

targetIndices = find(strcmp(cst(:, 3), 'TARGET'));
if isempty(targetIndices)
    error('At least one TARGET structure is required for imported-dataset planning.');
end

fprintf('MEDICALMATH_STAGE|structure_roles|Applying explicitly reviewed TARGET/OAR roles.\n');
fflush(stdout);

% Apply multiple structure-specific matRad dose objectives.
objectiveDefinitions = planConfig.objectiveDefinitions;
if isempty(objectiveDefinitions)
    error('At least one dose objective is required for imported-dataset planning.');
end

for objectiveIndex = 1:numel(objectiveDefinitions)
    definition = objectiveDefinitions(objectiveIndex);
    requestedName = strtrim(char(definition.structureName));

    structureIndex = [];
    for structureCursor = 1:size(cst, 1)
        if strcmp(strtrim(char(cst{structureCursor, 2})), requestedName)
            structureIndex = structureCursor;
            break;
        end
    end

    if isempty(structureIndex)
        error('Objective %d references an unknown or ignored structure "%s".', ...
            objectiveIndex, requestedName);
    end

    role = char(cst{structureIndex, 3});
    objectiveType = char(definition.type);
    penalty = double(definition.penalty);
    % The UI stores dose thresholds in Gy per fraction. matRad objective
    % parameters are course-dose values and are internally fraction-scaled.
    referenceDose = double(definition.doseGy) * double(planConfig.numOfFractions);

    switch objectiveType
        case 'squaredDeviation'
            objective = DoseObjectives.matRad_SquaredDeviation( ...
                penalty, referenceDose);

        case 'squaredUnderdosing'
            if ~strcmp(role, 'TARGET')
                error('Squared underdosing requires a TARGET structure: %s.', requestedName);
            end
            objective = DoseObjectives.matRad_SquaredUnderdosing( ...
                penalty, referenceDose);

        case 'squaredOverdosing'
            if ~strcmp(role, 'OAR')
                error('Squared overdosing requires an OAR structure: %s.', requestedName);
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

    currentObjectives = cst{structureIndex, 6};
    if isempty(currentObjectives) || ~iscell(currentObjectives)
        currentObjectives = {};
    end
    currentObjectives{end + 1} = struct(objective);
    cst{structureIndex, 6} = currentObjectives;
end

% Apply explicit hard dose constraints to the same working CST copy.
% The imported patient_data.mat file remains unchanged.
constraintDefinitions = planConfig.constraintDefinitions;
for constraintIndex = 1:numel(constraintDefinitions)
    definition = constraintDefinitions(constraintIndex);
    requestedName = strtrim(char(definition.structureName));

    structureIndex = [];
    for structureCursor = 1:size(cst, 1)
        if strcmp(strtrim(char(cst{structureCursor, 2})), requestedName)
            structureIndex = structureCursor;
            break;
        end
    end

    if isempty(structureIndex)
        error('Constraint %d references an unknown or ignored structure "%s".', ...
            constraintIndex, requestedName);
    end

    role = char(cst{structureIndex, 3});
    constraintDose = double(definition.doseGyPerFraction) * ...
        double(planConfig.numOfFractions);

    switch char(definition.type)
        case 'minDose'
            if ~strcmp(role, 'TARGET')
                error('Minimum-dose constraints require a TARGET: %s.', requestedName);
            end
            doseConstraint = DoseConstraints.matRad_MinMaxDose( ...
                constraintDose, Inf, 'approx');

        case 'maxDose'
            if ~strcmp(role, 'OAR')
                error('Maximum-dose constraints require an OAR: %s.', requestedName);
            end
            doseConstraint = DoseConstraints.matRad_MinMaxDose( ...
                0, constraintDose, 'approx');

        case 'maxMeanDose'
            if ~strcmp(role, 'OAR')
                error('Maximum mean-dose constraints require an OAR: %s.', requestedName);
            end
            doseConstraint = DoseConstraints.matRad_MinMaxMeanDose( ...
                0, constraintDose);

        otherwise
            error('Unsupported dose constraint type "%s".', char(definition.type));
    end

    currentObjectives = cst{structureIndex, 6};
    if isempty(currentObjectives) || ~iscell(currentObjectives)
        currentObjectives = {};
    end
    currentObjectives{end + 1} = struct(doseConstraint);
    cst{structureIndex, 6} = currentObjectives;
end

% Every TARGET must have at least one target-directed objective.
for i = 1:numel(targetIndices)
    structureIndex = targetIndices(i);
    name = strtrim(char(cst{structureIndex, 2}));
    objectiveList = cst{structureIndex, 6};

    if isempty(objectiveList)
        error('TARGET structure "%s" has no optimization objective.', name);
    end
end

radiationMode = char(planConfig.radiationMode);
if strcmp(radiationMode, 'photons')
    planLabel = 'photon IMRT';
else
    planLabel = [radiationMode ' IMPT'];
end
fprintf('MEDICALMATH_STAGE|plan_setup|Preparing %s with %s / %s.\\n', ...
    planLabel, char(planConfig.bioModel), char(planConfig.optimizationQuantity));
fflush(stdout);

pln = struct();
pln.numOfFractions = double(planConfig.numOfFractions);
pln.radiationMode = radiationMode;
pln.machine = 'Generic';
pln.bioModel = char(planConfig.bioModel);
if syntheticMotion.enabled
    pln.multScen = matRad_multScen(ct, 'nomScen');
else
    pln.multScen = 'nomScen';
end

pln.propStf.bixelWidth = double(planConfig.beamletWidthMm);
pln.propStf.gantryAngles = double(planConfig.gantryAngles(:)');
pln.propStf.couchAngles = double(planConfig.couchAngles(:)');
if isfield(planConfig, 'isocenterMm') && ...
        numel(planConfig.isocenterMm) == 3
    pln.propStf.isoCenter = double(planConfig.isocenterMm(:)');
else
    pln.propStf.isoCenter = matRad_getIsoCenter(cst, ct, 0);
end

gridResolution = double(planConfig.doseGridResolutionMm);
if strcmp(radiationMode, 'photons')
    % Photon IMRT uses the supported SVD pencil-beam dose engine.
    pln.propDoseCalc.engine = 'SVDPB';
else
    % Particle IMPT uses the bundled Generic proton/carbon machine data
    % and matRad's analytical Hong particle pencil-beam engine. Biological
    % model and LET requirements are validated by the dose-engine factory.
    pln.propDoseCalc.engine = 'HongPB';
    pln.propDoseCalc.calcLET = false;
    pln.propStf.longitudinalSpotSpacing = ...
        double(planConfig.longitudinalSpotSpacingMm);
end
pln.propDoseCalc.doseGrid.resolution.x = gridResolution;
pln.propDoseCalc.doseGrid.resolution.y = gridResolution;
pln.propDoseCalc.doseGrid.resolution.z = gridResolution;

pln.propOpt.quantityOpt = char(planConfig.optimizationQuantity);
pln.propOpt.maxIter = double(planConfig.maxIterations);
pln.propOpt.optimizer = struct( ...
    'name', 'IPOPT', ...
    'options', struct( ...
        'max_iter', double(planConfig.maxIterations), ...
        'tol', double(planConfig.convergenceTolerance)));
pln.propOpt.runDAO = logical(planConfig.runDAO);
pln.propSeq.runSequencing = logical(planConfig.runSequencing);
% matRad 3.2.3 reads the number of MLC stratification levels here.
pln.propSeq.sequencingLevel = double(planConfig.sequencingLevel);

fprintf('MEDICALMATH_STAGE|steering|Generating beam geometry and steering file.\n');
fflush(stdout);
stf = matRad_generateStf(ct, cst, pln);

fprintf('MEDICALMATH_STAGE|dose_influence|Calculating the dose influence matrix from the imported CT.\n');
fflush(stdout);
dij = matRad_calcDoseInfluence(ct, cst, stf, pln);

fprintf('MEDICALMATH_STAGE|fluence_optimization|Optimizing %s using %s / %s.\\n', ...
    radiationMode, char(planConfig.bioModel), char(planConfig.optimizationQuantity));
fflush(stdout);
resultGUI = matRad_fluenceOptimization(dij, cst, pln);

% matRad's photon SVD engine calculates physical dose. For photon LQ
% optimization, materialize the derived voxel maps explicitly from the
% reviewed per-structure alphaX/betaX values used by the optimizer.
biologicalMetadata = struct();
biologicalMetadata.available = false;
biologicalMetadata.model = char(planConfig.bioModel);
biologicalMetadata.optimizationQuantity = char(planConfig.optimizationQuantity);
biologicalMetadata.method = 'matRad 3.2.3 biological model / LQ post-processing';
biologicalMetadata.quantities = {};

if strcmp(radiationMode, 'photons') && ...
        ~strcmp(char(planConfig.optimizationQuantity), 'physicalDose')
    fprintf('MEDICALMATH_STAGE|biological_postprocess|Building photon LQ effect, RBE-equivalent dose, alpha, beta and BED maps.\\n');
    fflush(stdout);

    [alphaCells, betaCells] = matRad_getPhotonLQMParameters( ...
        cst, numel(resultGUI.physicalDose));
    alphaX = double(alphaCells{1}(:));
    betaX = double(betaCells{1}(:));
    physicalDoseVector = double(resultGUI.physicalDose(:));
    validBiology = alphaX > 0 & betaX > 0 & isfinite(alphaX) & isfinite(betaX);

    effectVector = zeros(size(physicalDoseVector));
    effectVector(validBiology) = ...
        alphaX(validBiology) .* physicalDoseVector(validBiology) + ...
        betaX(validBiology) .* physicalDoseVector(validBiology).^2;

    bedVector = zeros(size(physicalDoseVector));
    bedVector(validBiology) = effectVector(validBiology) ./ alphaX(validBiology);

    rbeDoseVector = zeros(size(physicalDoseVector));
    rbeVector = zeros(size(physicalDoseVector));
    doseMask = physicalDoseVector > 0 & validBiology;
    rbeDoseVector(doseMask) = physicalDoseVector(doseMask);
    rbeVector(doseMask) = 1;

    resultGUI.effect = reshape(effectVector, size(resultGUI.physicalDose));
    resultGUI.RBExDose = reshape(rbeDoseVector, size(resultGUI.physicalDose));
    resultGUI.RBE = reshape(rbeVector, size(resultGUI.physicalDose));
    resultGUI.alpha = reshape(alphaX, size(resultGUI.physicalDose));
    resultGUI.beta = reshape(betaX, size(resultGUI.physicalDose));
    resultGUI.BED = reshape(bedVector, size(resultGUI.physicalDose));

    biologicalMetadata.available = true;
    biologicalMetadata.model = 'Photon LQ tissue parameters';
    biologicalMetadata.method = 'Per-fraction LQ effect and BED from reviewed alphaX/betaX; photon RBE is defined as 1.0.';
    biologicalMetadata.quantities = {'effect', 'RBExDose', 'RBE', 'alpha', 'beta', 'BED'};
    biologicalMetadata.rbeConvention = 'Photon reference RBE=1.0; no variable-RBE claim.';
elseif ~strcmp(radiationMode, 'photons') && ~strcmp(char(planConfig.bioModel), 'none')
    requiredOutputs = {'effect', 'RBExDose', 'RBE', 'alpha', 'beta'};
    for biologicalIndex = 1:numel(requiredOutputs)
        biologicalName = requiredOutputs{biologicalIndex};
        if ~isfield(resultGUI, biologicalName) || ...
                ~isnumeric(resultGUI.(biologicalName)) || ...
                ~isequal(size(resultGUI.(biologicalName)), size(resultGUI.physicalDose))
            error('Selected matRad biological model "%s" did not produce the required %s volume.', ...
                char(planConfig.bioModel), biologicalName);
        end
        biologicalMetadata.quantities{end + 1} = biologicalName;
    end
    if isfield(resultGUI, 'BED')
        biologicalMetadata.quantities{end + 1} = 'BED';
    end
    biologicalMetadata.available = true;
    biologicalMetadata.method = 'Native matRad 3.2.3 biological model outputs from the selected Generic particle machine and HongPB engine.';
    biologicalMetadata.rbeConvention = 'Model-specific matRad RBE output; inspect model and machine provenance.';
end

% Run matRad's actual 4D dose workflow when synthetic motion is enabled.
% This remains separate from the static optimization result and its DVH/QIs.
if syntheticMotion.enabled
    fprintf('MEDICALMATH_STAGE|four_d_accumulation|Calculating phase dose and accumulating it through pull deformation fields.\\n');
    fflush(stdout);

    if ~isfield(resultGUI, 'w') || isempty(resultGUI.w) || ...
            ~isfield(dij, 'totalNumOfBixels') || ...
            numel(resultGUI.w) ~= double(dij.totalNumOfBixels)
        error('The optimized fluence vector is incompatible with the 4D bixel phase matrix.');
    end

    totalPhaseMatrix = ones( ...
        double(dij.totalNumOfBixels), double(ct.numOfCtScen)) ./ double(ct.numOfCtScen);
    totalPhaseMatrix = bsxfun(@times, totalPhaseMatrix, double(resultGUI.w(:)));

    fourDResultGUI = matRad_calc4dDose( ...
        ct, pln, dij, stf, cst, resultGUI, totalPhaseMatrix, 'DDM');

    if ~isfield(fourDResultGUI, 'accPhysicalDose') || ...
            ~isequal(size(fourDResultGUI.accPhysicalDose), double(ct.cubeDim))
        error('matRad 4D accumulation did not return a dose cube matching the original CT voxel grid.');
    end

    fourDAccumulatedDose = double(fourDResultGUI.accPhysicalDose);
    if any(~isfinite(fourDAccumulatedDose(:)))
        error('matRad 4D accumulation returned non-finite dose values.');
    end
    fourDMetadata.completed = true;
    fourDMetadata.minimumDoseGyPerFraction = double(min(fourDAccumulatedDose(:)));
    fourDMetadata.maximumDoseGyPerFraction = double(max(fourDAccumulatedDose(:)));
    fprintf('MEDICALMATH_STAGE|four_d_complete|Synthetic 4D dose accumulation completed using matRad DDM.\\n');
    fflush(stdout);
end

% Optional independent forward-dose pass from the optimized fluence weights.
% This recalculates physical dose through the selected dose engine rather
% than multiplying the already computed dose-influence matrix.
forwardDoseVerification = struct();
forwardDoseVerification.requested = logical(planConfig.runForwardDoseCheck);
forwardDoseVerification.completed = false;
forwardDoseVerification.comparison = 'not_requested';

if forwardDoseVerification.requested
    fprintf('MEDICALMATH_STAGE|forward_dose|Recalculating imported-case dose directly from optimized fluence weights.\\n');
    fflush(stdout);

    if isfield(resultGUI, 'wUnsequenced') && ~isempty(resultGUI.wUnsequenced)
        forwardWeights = resultGUI.wUnsequenced;
    elseif isfield(resultGUI, 'w') && ~isempty(resultGUI.w)
        forwardWeights = resultGUI.w;
    else
        error('Forward-dose verification requested, but optimized fluence weights are unavailable.');
    end

    forwardEngine = DoseEngines.matRad_DoseEngineBase.getEngineFromPln(pln);
    forwardResult = forwardEngine.calcDoseForward(ct, cst, stf, forwardWeights);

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
    forwardDoseVerification.requested = true;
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
planConfig.forwardDoseVerification = forwardDoseVerification;


if logical(planConfig.runSequencing)
    fprintf('MEDICALMATH_STAGE|sequencing|Running MLC sequencing.\n');
    fflush(stdout);
    resultGUI = matRad_sequencing(resultGUI, stf, dij, pln);
else
    fprintf('MEDICALMATH_STAGE|sequencing_skipped|MLC sequencing was disabled.\n');
    fflush(stdout);
end

if logical(planConfig.runDAO)
    if ~logical(planConfig.runSequencing)
        error('DAO requires sequencing to be enabled.');
    end
    fprintf('MEDICALMATH_STAGE|dao|Running direct aperture optimization.\n');
    fflush(stdout);
    resultGUI = matRad_directApertureOptimization( ...
        dij, cst, resultGUI.apertureInfo, resultGUI, pln);
end

fprintf('MEDICALMATH_STAGE|plan_analysis|Calculating DVHs and quality indicators.\n');
fflush(stdout);
resultGUI = matRad_planAnalysis(resultGUI, ct, cst, stf, pln);

% The shared exporter reads this metadata and writes results into the
% session-local plan directory, separate from the TG-119 demonstration.
medicalMathConfig = planConfig;
medicalMathConfig.objectives = struct();
medicalMathConfig.dataset = 'User-supplied CT + RTSTRUCT';
medicalMathConfig.planName = 'Imported CT research plan';
medicalMathConfig.outputDirectory = outputDirectory;
medicalMathConfig.patientSpecific = true;
medicalMathConfig.roleReview = config.roleReview;
medicalMathConfig.constraintDefinitions = constraintDefinitions;
medicalMathConfig.syntheticMotion = syntheticMotion;
medicalMathConfig.fourDMetadata = fourDMetadata;
medicalMathConfig.biologicalMetadata = biologicalMetadata;

fprintf('MEDICALMATH_STAGE|completed|Imported CT photon research calculation completed.\n');
fflush(stdout);
